import { readFile, writeFile, mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, extname, basename } from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { runAnalysisPipeline } from "../js/pipeline/runAnalysisPipeline.js";
import { malodyToOsu } from "./malodyToOsu.js";

const execFileAsync = promisify(execFile);

function looksLikeOsuText(text) {
    return /^\s*osu file format/i.test(text)
        || /^\s*\[HitObjects\]\s*$/m.test(text)
        || /^\s*\[General\]\s*$/m.test(text);
}

async function extractMcz(filePath) {
    const dir = await mkdtemp(join(tmpdir(), "mania-mcz-"));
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
                        MANIA_ARCHIVE_PATH: filePath,
                        MANIA_OUT_DIR: dir,
                    },
                },
            );
        } else {
            await execFileAsync("tar", ["-xf", filePath, "-C", dir], { windowsHide: true });
        }

        async function findFirstMc(currentDir) {
            const entries = await readdir(currentDir, { withFileTypes: true });
            for (const entry of entries) {
                const fullPath = join(currentDir, entry.name);
                if (entry.isDirectory()) {
                    const found = await findFirstMc(fullPath);
                    if (found) return found;
                } else if (entry.isFile() && entry.name.toLowerCase().endsWith(".mc")) {
                    return fullPath;
                }
            }
            return null;
        }

        const chartPath = await findFirstMc(dir);
        if (!chartPath) {
            throw new Error("No .mc file found inside the .mcz archive");
        }
        return await readFile(chartPath, "utf8");
    } finally {
        await rm(dir, { recursive: true, force: true });
    }
}

async function readChartFile(filePath) {
    const ext = extname(filePath).toLowerCase();

    if (ext === ".mcz") {
        const jsonText = await extractMcz(filePath);
        let mc;
        try {
            mc = JSON.parse(jsonText);
        } catch (err) {
            throw new Error(`Failed to parse .mc inside .mcz: ${err.message}`);
        }
        return { format: "malody", source: "malody", mc, rawText: null };
    }

    const rawText = await readFile(filePath, "utf8");

    if (ext === ".mc") {
        let mc;
        try {
            mc = JSON.parse(rawText);
        } catch (err) {
            throw new Error(`Failed to parse Malody JSON: ${err.message}`);
        }
        return { format: "malody", source: "malody", mc, rawText };
    }

    if (ext === ".osu" || looksLikeOsuText(rawText)) {
        return { format: "osu", source: "osu", mc: null, rawText };
    }

    throw new Error(`Unsupported chart format for: ${basename(filePath)}`);
}

function normalizeOptions(options = {}) {
    const algorithm = options.algorithm || "Mixed";
    const speedRate = Number.isFinite(Number(options.rate)) ? Number(options.rate) : 1;
    const odFlag = options.od !== undefined && options.od !== null
        ? (options.od === "HR" || options.od === "EZ" ? options.od : Number(options.od))
        : null;

    return {
        algorithm,
        pipeline: {
            speedRate,
            odFlag,
            cvtFlag: options.cvt || null,
            withGraph: false,
            extendedEstimationRange: options.extended === true,
            enableAlwaysShowLNDifficulty: options.alwaysLn === true,
            forceSunnyReferenceHo: options.forceSunnyReferenceHo !== false,
            forceSunnyWindow: options.forceSunnyWindow !== false,
            enableAnalyzeLN: options.analyzeLn === true,
            display6kLevel: options.display6kLevel !== false,
            withPattern: options.withPattern !== false,
            withEtterna: options.ett === true,
            withInterlude: options.interlude === true,
            withPpMetrics: options.pp === true,
            classicMod: options.classic === true,
            etternaVersion: options.etternaVersion || "0.72.3",
            companellaEtternaVersion: options.companellaEtternaVersion || "0.74.0",
        },
    };
}

function sanitizePipelineResult(result, source) {
    const rework = result.rework || {};
    const patternReport = result.patternReport || null;

    const finiteOrNull = (value) => {
        if (value === null || value === undefined || value === "") {
            return null;
        }
        const number = Number(value);
        return Number.isFinite(number) ? number : null;
    };

    return {
        format: source,
        keys: Number(result.parsedSummary?.columnCount) || 0,
        lnRatio: Number(result.parsedSummary?.lnRatio) || 0,
        metadata: result.parsedSummary?.metadata || {},
        algorithm: result.actualEstimatorAlgorithm || null,
        star: finiteOrNull(rework.star),
        estDiff: rework.estDiff ?? null,
        numericDifficulty: finiteOrNull(rework.numericDifficulty),
        sunnyStar: finiteOrNull(result.sunnyStar),
        modeTag: patternReport?.ModeTag ?? null,
        category: patternReport?.Category ?? null,
        svAmount: patternReport?.SVAmount ?? null,
        lnPercent: patternReport?.LNPercent ?? null,
        patternReport,
        patternTopFiveClusters: Array.isArray(result.patternTopFiveClusters)
            ? result.patternTopFiveClusters
            : [],
        sixKConst: result.sixKConst ?? null,
        vibro: result.vibro ?? null,
        ettResult: result.ettResult ?? null,
        ettError: result.ettError ?? null,
        interludeStar: finiteOrNull(result.interludeStar),
        interludeError: result.interludeError ?? null,
        patternError: result.patternError ?? null,
    };
}

export async function analyzeFile(filePath, options = {}) {
    const loaded = await readChartFile(filePath);
    const normalized = normalizeOptions(options);

    let rawText;
    let malodyMeta = null;

    if (loaded.format === "malody") {
        const converted = malodyToOsu(loaded.mc, {
            od: normalized.pipeline.odFlag ?? 8,
        });
        rawText = converted.rawOsu;
        malodyMeta = converted.meta;
    } else {
        rawText = loaded.rawText;
    }

    const pipelineResult = await runAnalysisPipeline({
        rawText,
        estimatorAlgorithm: normalized.algorithm,
        options: normalized.pipeline,
    });

    const result = sanitizePipelineResult(pipelineResult, loaded.format);
    if (malodyMeta) {
        result.metadata = { ...result.metadata, ...malodyMeta };
    }
    return result;
}

export async function analyzeText(text, options = {}) {
    const normalized = normalizeOptions(options);
    const pipelineResult = await runAnalysisPipeline({
        rawText: text,
        estimatorAlgorithm: normalized.algorithm,
        options: normalized.pipeline,
    });
    return sanitizePipelineResult(pipelineResult, "osu");
}

export async function analyzeBuffer(fileName, buffer, options = {}) {
    const dir = await mkdtemp(join(tmpdir(), "mania-upload-"));
    const ext = extname(fileName || "chart.osu").toLowerCase() || ".osu";
    const tempPath = join(dir, `chart${ext}`);
    try {
        await writeFile(tempPath, buffer);
        return await analyzeFile(tempPath, options);
    } finally {
        await rm(dir, { recursive: true, force: true });
    }
}

export { readChartFile };
