import { createServer } from "node:http";
import { readFile, stat } from "node:fs/promises";
import { extname, join, normalize, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { exec, execFile } from "node:child_process";
import { promisify } from "node:util";
import { analyzeBuffer } from "./lib/analyze.js";
import { analyzePack, analyzePath } from "./lib/pack.js";

const execAsync = promisify(exec);
const execFileAsync = promisify(execFile);
const __dirname = fileURLToPath(new URL(".", import.meta.url));
const PUBLIC_DIR = join(__dirname, "public");
const PORT = Number(process.env.MANIA_PORT || 4600);

const MIME = {
    ".html": "text/html; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".js": "text/javascript; charset=utf-8",
    ".json": "application/json; charset=utf-8",
    ".svg": "image/svg+xml",
    ".png": "image/png",
    ".ico": "image/x-icon",
};

function safeJoin(base, target) {
    const resolved = normalize(join(base, target));
    if (!resolved.startsWith(normalize(base))) {
        return null;
    }
    return resolved;
}

async function pickNativePath(kind = "file") {
    const script = kind === "folder"
        ? [
            "[Console]::OutputEncoding = [System.Text.Encoding]::UTF8",
            "Add-Type -AssemblyName System.Windows.Forms",
            "$d = New-Object System.Windows.Forms.FolderBrowserDialog",
            "$d.Description = 'Select a chart folder'",
            "if ($d.ShowDialog() -eq [System.Windows.Forms.DialogResult]::OK) {",
            "    [Console]::Out.Write($d.SelectedPath)",
            "}",
        ].join("; ")
        : [
            "[Console]::OutputEncoding = [System.Text.Encoding]::UTF8",
            "Add-Type -AssemblyName System.Windows.Forms",
            "$d = New-Object System.Windows.Forms.OpenFileDialog",
            "$d.Filter = 'Charts (*.osu;*.mc;*.osz;*.mcz)|*.osu;*.mc;*.osz;*.mcz|All files (*.*)|*.*'",
            "if ($d.ShowDialog() -eq [System.Windows.Forms.DialogResult]::OK) {",
            "    [Console]::Out.Write($d.FileName)",
            "}",
        ].join("; ");

    const { stdout } = await execFileAsync(
        "powershell.exe",
        ["-NoProfile", "-STA", "-Command", script],
        { windowsHide: true },
    );
    const selectedPath = String(stdout || "").trim();
    if (!selectedPath) {
        throw new Error("未选择任何路径");
    }
    return selectedPath;
}

async function serveStatic(res, pathname) {
    let relative = pathname === "/" ? "index.html" : pathname.slice(1);
    relative = decodeURIComponent(relative);
    const filePath = safeJoin(PUBLIC_DIR, relative);
    if (!filePath) {
        res.writeHead(403).end("Forbidden");
        return;
    }

    try {
        const info = await stat(filePath);
        if (!info.isFile()) {
            throw new Error("not a file");
        }
        const data = await readFile(filePath);
        const type = MIME[extname(filePath).toLowerCase()] || "application/octet-stream";
        res.writeHead(200, { "Content-Type": type, "Cache-Control": "no-store" });
        res.end(data);
    } catch {
        res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
        res.end("Not found");
    }
}

function readJsonBody(req) {
    return new Promise((resolve, reject) => {
        let body = "";
        req.setEncoding("utf8");
        req.on("data", (chunk) => {
            body += chunk;
            if (body.length > 100 * 1024 * 1024) {
                reject(new Error("Upload too large"));
                req.destroy();
            }
        });
        req.on("end", () => {
            try {
                resolve(body ? JSON.parse(body) : {});
            } catch (err) {
                reject(new Error(`Invalid JSON: ${err.message}`));
            }
        });
        req.on("error", reject);
    });
}

async function handleAnalyze(req, res) {
    try {
        const payload = await readJsonBody(req);
        const fileName = String(payload.fileName || "chart.osu");
        const base64 = String(payload.base64 || "");
        if (!base64) {
            throw new Error("No file content received");
        }

        const buffer = Buffer.from(base64, "base64");
        const options = payload.options && typeof payload.options === "object" ? payload.options : {};

        const result = await analyzeBuffer(fileName, buffer, options);
        res.writeHead(200, { "Content-Type": "application/json; charset=utf-8" });
        res.end(JSON.stringify({ ok: true, result }));
    } catch (err) {
        res.writeHead(200, { "Content-Type": "application/json; charset=utf-8" });
        res.end(JSON.stringify({ ok: false, error: String(err?.message || err) }));
    }
}

async function handleAnalyzePack(req, res) {
    try {
        const payload = await readJsonBody(req);
        const files = Array.isArray(payload.files) ? payload.files : [];
        if (!files.length) {
            throw new Error("No files received");
        }

        const buffers = files.map((file) => ({
            name: String(file.name || "chart.osu"),
            buffer: Buffer.from(String(file.base64 || ""), "base64"),
        }));
        const options = payload.options && typeof payload.options === "object" ? payload.options : {};

        const charts = await analyzePack(buffers, options);
        res.writeHead(200, { "Content-Type": "application/json; charset=utf-8" });
        res.end(JSON.stringify({ ok: true, charts }));
    } catch (err) {
        res.writeHead(200, { "Content-Type": "application/json; charset=utf-8" });
        res.end(JSON.stringify({ ok: false, error: String(err?.message || err) }));
    }
}

async function handleAnalyzePath(req, res) {
    try {
        const payload = await readJsonBody(req);
        const path = String(payload.path || "").trim();
        if (!path) {
            throw new Error("No path received");
        }
        const options = payload.options && typeof payload.options === "object" ? payload.options : {};
        const charts = await analyzePath(path, options);
        res.writeHead(200, { "Content-Type": "application/json; charset=utf-8" });
        res.end(JSON.stringify({ ok: true, charts }));
    } catch (err) {
        res.writeHead(200, { "Content-Type": "application/json; charset=utf-8" });
        res.end(JSON.stringify({ ok: false, error: String(err?.message || err) }));
    }
}

async function handleNativePicker(res, kind) {
    try {
        const path = await pickNativePath(kind);
        res.writeHead(200, { "Content-Type": "application/json; charset=utf-8" });
        res.end(JSON.stringify({ ok: true, path }));
    } catch (err) {
        res.writeHead(200, { "Content-Type": "application/json; charset=utf-8" });
        res.end(JSON.stringify({ ok: false, error: String(err?.message || err) }));
    }
}

const server = createServer(async (req, res) => {
    res.setHeader("Access-Control-Allow-Origin", "*");
    res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
    res.setHeader("Access-Control-Allow-Headers", "Content-Type");

    if (req.method === "OPTIONS") {
        res.writeHead(204).end();
        return;
    }

    const { pathname } = new URL(req.url, `http://${req.headers.host || "localhost"}`);

    if (req.method === "GET" && pathname === "/api/health") {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ ok: true, version: "1.0.0" }));
        return;
    }

    if (req.method === "POST" && pathname === "/api/analyze") {
        await handleAnalyze(req, res);
        return;
    }

    if (req.method === "POST" && pathname === "/api/analyze-pack") {
        await handleAnalyzePack(req, res);
        return;
    }

    if (req.method === "POST" && pathname === "/api/analyze-path") {
        await handleAnalyzePath(req, res);
        return;
    }

    if (req.method === "POST" && pathname === "/api/pick-file") {
        await handleNativePicker(res, "file");
        return;
    }

    if (req.method === "POST" && pathname === "/api/pick-folder") {
        await handleNativePicker(res, "folder");
        return;
    }

    if (req.method === "GET" && pathname.startsWith("/api/")) {
        res.writeHead(404, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: "Not found" }));
        return;
    }

    if (req.method === "GET") {
        await serveStatic(res, pathname);
        return;
    }

    res.writeHead(405).end("Method not allowed");
});

server.on("error", (err) => {
    if (err.code === "EADDRINUSE") {
        console.error(`[错误] 端口 ${PORT} 已被占用。`);
        console.error("请关闭另一个实例，或改用其他端口：");
        console.error(`  $env:MANIA_PORT=4601; node server.js`);
    } else {
        console.error(`[错误] 启动服务失败: ${err.message}`);
    }
    process.exit(1);
});

function openBrowser(url) {
    const platform = process.platform;
    let command;
    if (platform === "win32") {
        command = `start "" "${url}"`;
    } else if (platform === "darwin") {
        command = `open "${url}"`;
    } else {
        command = `xdg-open "${url}"`;
    }
    execAsync(command, { windowsHide: true }).catch(() => {});
}

server.listen(PORT, () => {
    const url = `http://localhost:${PORT}`;
    console.log("============================================");
    console.log("  Mania Map Analyser 已启动");
    console.log(`  图形界面地址: ${url}`);
    console.log("============================================");
    console.log("");
    console.log("浏览器已自动打开。");
    console.log("关闭本窗口或按 Ctrl+C 即可停止服务。");
    openBrowser(url);
});
