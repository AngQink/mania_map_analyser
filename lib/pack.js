import { mkdtemp, mkdir, readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { join, extname, basename, dirname, relative } from "node:path";
import { tmpdir } from "node:os";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { analyzeBuffer } from "./analyze.js";

const execFileAsync = promisify(execFile);

export function isArchive(name) {
    const ext = extname(String(name || "")).toLowerCase();
    return ext === ".osz" || ext === ".mcz" || ext === ".zip";
}

export function isChartFile(name) {
    const ext = extname(String(name || "")).toLowerCase();
    return ext === ".osu" || ext === ".mc";
}

export function isImageFile(name) {
    const ext = extname(String(name || "")).toLowerCase();
    return ext === ".jpg" || ext === ".jpeg" || ext === ".png";
}

async function walkDir(dir, baseDir, out) {
    const entries = await readdir(dir, { withFileTypes: true });
    for (const entry of entries) {
        const fullPath = join(dir, entry.name);
        if (entry.isDirectory()) {
            await walkDir(fullPath, baseDir, out);
        } else if (entry.isFile()) {
            out.push({
                name: relative(baseDir, fullPath).replaceAll("\\", "/"),
                path: fullPath,
            });
        }
    }
}

async function extractArchiveBuffer(buffer, fileName) {
    const dir = await mkdtemp(join(tmpdir(), "mania-pack-"));
    const archivePath = join(dir, "archive.zip");
    const outDir = join(dir, "out");
    await mkdir(outDir, { recursive: true });
    await writeFile(archivePath, buffer);

    try {
        if (process.platform === "win32") {
            const extractScript = [
                "Add-Type -AssemblyName System.IO.Compression.FileSystem",
                "$zipPath = $env:MANIA_ARCHIVE_PATH",
                "$outDir = $env:MANIA_OUT_DIR",
                "$zip = [System.IO.Compression.ZipFile]::OpenRead($zipPath)",
                "try {",
                "  foreach ($entry in $zip.Entries) {",
                "    $relPath = $entry.FullName -replace '/', '\\'",
                "    $parts = @()",
                "    foreach ($part in ($relPath -split '[\\\\/]')) {",
                "      $name = $part",
                "      if (-not [string]::IsNullOrWhiteSpace($name) -and $name -ne '.') {",
                "        $name = $name -replace '[<>:\"|?*]', '_'",
                "        $name = $name.TrimEnd(' ', '.')",
                "        $parts += $name",
                "      }",
                "    }",
                "    $rel = $parts -join '\\'",
                "    if ([string]::IsNullOrEmpty($rel)) { continue }",
                "    $dest = Join-Path $outDir $rel",
                "    if ($entry.FullName.EndsWith('/')) {",
                "      New-Item -ItemType Directory -Force -Path $dest | Out-Null",
                "    } else {",
                "      $parent = Split-Path -Parent $dest",
                "      if ($parent) { New-Item -ItemType Directory -Force -Path $parent | Out-Null }",
                "      $src = $entry.Open()",
                "      try {",
                "        $dst = [System.IO.File]::Open($dest, [System.IO.FileMode]::Create, [System.IO.FileAccess]::Write)",
                "        try { $src.CopyTo($dst) } finally { $dst.Dispose() }",
                "      } finally { $src.Dispose() }",
                "    }",
                "  }",
                "} finally {",
                "  $zip.Dispose()",
                "}",
            ].join("\n");
            const encodedScript = Buffer.from(extractScript, "utf16le").toString("base64");
            await execFileAsync(
                "powershell.exe",
                ["-NoProfile", "-EncodedCommand", encodedScript],
                {
                    windowsHide: true,
                    env: {
                        ...process.env,
                        MANIA_ARCHIVE_PATH: archivePath,
                        MANIA_OUT_DIR: outDir,
                    },
                },
            );
        } else {
            await execFileAsync("tar", ["-xf", archivePath, "-C", outDir], { windowsHide: true });
        }

        const walked = [];
        await walkDir(outDir, outDir, walked);
        const result = [];
        for (const item of walked) {
            result.push({ name: item.name, buffer: await readFile(item.path) });
        }
        return result;
    } finally {
        await rm(dir, { recursive: true, force: true });
    }
}

function parseOsuBackground(text) {
    const lines = String(text || "").split(/\r?\n/);
    for (const raw of lines) {
        const line = raw.trim();
        if (!line || line.startsWith("//") || line.startsWith("[")) {
            continue;
        }
        const match = line.match(/^\s*0\s*,\s*0\s*,\s*"([^"]+)"\s*(?:,|$)/);
        if (match) {
            return match[1].trim();
        }
    }
    return null;
}

function parseMalodyBackground(mc) {
    if (!mc || typeof mc !== "object") {
        return null;
    }
    const meta = mc.meta && typeof mc.meta === "object" ? mc.meta : {};
    const bg = meta.background || meta.bg;
    return typeof bg === "string" && bg.trim() ? bg.trim() : null;
}

function parseOsuBeatmapSetId(chartBuffer) {
    const text = chartBuffer.toString("utf8");
    const lines = text.split(/\r?\n/);
    for (const raw of lines) {
        const line = raw.trim();
        const match = line.match(/^BeatmapSetID\s*:\s*(-?\d+)/i);
        if (match) {
            const id = Number(match[1]);
            return Number.isFinite(id) && id > 0 ? id : null;
        }
    }
    return null;
}

function osuCoverUrl(beatmapSetId) {
    return beatmapSetId ? `https://assets.ppy.sh/beatmaps/${beatmapSetId}/covers/cover@2x.jpg` : null;
}

function findBackgroundFile(chartName, chartBuffer, imageFiles) {
    let reference = null;
    const lower = String(chartName || "").toLowerCase();
    if (lower.endsWith(".osu")) {
        reference = parseOsuBackground(chartBuffer.toString("utf8"));
    } else if (lower.endsWith(".mc")) {
        try {
            reference = parseMalodyBackground(JSON.parse(chartBuffer.toString("utf8")));
        } catch {
            reference = null;
        }
    }

    if (!reference) {
        return null;
    }

    const refBase = basename(reference).toLowerCase();
    return imageFiles.find((img) => basename(img.name).toLowerCase() === refBase) || null;
}

export async function analyzePack(files, options = {}) {
    const incoming = Array.isArray(files) ? files : [];
    const expanded = [];

    for (const file of incoming) {
        if (isArchive(file.name)) {
            const extracted = await extractArchiveBuffer(file.buffer, file.name);
            expanded.push(...extracted);
        } else {
            expanded.push(file);
        }
    }

    const charts = expanded.filter((f) => isChartFile(f.name));
    const images = expanded.filter((f) => isImageFile(f.name));

    if (!charts.length) {
        throw new Error("没有找到任何 .osu 或 .mc 谱面文件");
    }

    const results = [];
    for (const chart of charts) {
        let analysis = null;
        let error = null;
        try {
            analysis = await analyzeBuffer(chart.name, chart.buffer, options);
        } catch (err) {
            error = String(err?.message || err);
        }

        let bgImage = findBackgroundFile(chart.name, chart.buffer, images);
        if (!bgImage && images.length === 1) {
            bgImage = images[0];
        }
        let remoteBgUrl = null;
        if (!bgImage && String(chart.name).toLowerCase().endsWith(".osu")) {
            remoteBgUrl = osuCoverUrl(parseOsuBeatmapSetId(chart.buffer));
        }
        if (!bgImage && String(chart.name).toLowerCase().endsWith(".mc")) {
            let reference = null;
            try {
                reference = parseMalodyBackground(JSON.parse(chart.buffer.toString("utf8")));
            } catch {
                reference = null;
            }
            if (reference && /^https?:\/\//i.test(reference)) {
                remoteBgUrl = reference;
            }
        }
        results.push({
            fileName: chart.name,
            title: analysis?.metadata?.title || analysis?.metadata?.Title || basename(chart.name),
            artist: analysis?.metadata?.artist || analysis?.metadata?.Artist || "",
            creator: analysis?.metadata?.creator || analysis?.metadata?.Creator || "",
            version: analysis?.metadata?.version || analysis?.metadata?.Version || "",
            keys: analysis?.keys || null,
            star: analysis?.star ?? null,
            estDiff: analysis?.estDiff ?? null,
            modeTag: analysis?.modeTag ?? null,
            result: analysis,
            error,
            bgName: bgImage?.name || null,
            bgData: bgImage ? bgImage.buffer.toString("base64") : null,
            bgMime: bgImage ? (
                extname(bgImage.name).toLowerCase() === ".png" ? "image/png" : "image/jpeg"
            ) : null,
            bgUrl: remoteBgUrl,
        });
    }

    const playableResults = results.filter((result) => !result.error && Number(result.keys) === 4);
    if (!playableResults.length) {
        throw new Error("该谱包中没有可分析的 4K Key 谱面（Malody 仅支持 Key 模式）");
    }

    playableResults.sort((a, b) => {
        if (a.title !== b.title) return a.title.localeCompare(b.title, "zh-CN");
        if (a.version !== b.version) return a.version.localeCompare(b.version, "zh-CN");
        return a.fileName.localeCompare(b.fileName, "zh-CN");
    });

    return playableResults;
}

async function readRelevantFilesInDir(dir, recursive) {
    const out = [];
    async function walk(current) {
        const entries = await readdir(current, { withFileTypes: true });
        for (const entry of entries) {
            const fullPath = join(current, entry.name);
            if (entry.isDirectory()) {
                if (recursive) {
                    await walk(fullPath);
                }
            } else if (entry.isFile() && (isChartFile(entry.name) || isImageFile(entry.name) || isArchive(entry.name))) {
                out.push({ name: relative(dir, fullPath).replaceAll("\\", "/"), buffer: await readFile(fullPath) });
            }
        }
    }
    await walk(dir);
    return out;
}

export async function analyzePath(inputPath, options = {}) {
    const info = await stat(inputPath);
    if (info.isDirectory()) {
        const files = await readRelevantFilesInDir(inputPath, true);
        if (!files.length) {
            throw new Error("该路径下没有找到谱面或曲绘文件");
        }
        return analyzePack(files, options);
    }

    const chartName = basename(inputPath);
    if (isArchive(chartName)) {
        return analyzePack([{ name: chartName, buffer: await readFile(inputPath) }], options);
    }

    if (!isChartFile(chartName)) {
        throw new Error("请选择 .osu、.mc、.osz 或 .mcz 谱面文件");
    }

    const dir = dirname(inputPath);
    const imageFiles = (await readRelevantFilesInDir(dir, false))
        .filter((file) => isImageFile(file.name));
    const selectedChart = { name: chartName, buffer: await readFile(inputPath) };
    return analyzePack([selectedChart, ...imageFiles], options);
}
