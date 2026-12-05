const dropzone = document.getElementById("dropzone");
const btnAnalyze = document.getElementById("btn-analyze");
const fileInfo = document.getElementById("file-info");
const chartPicker = document.getElementById("chart-picker");
const chartList = document.getElementById("chart-list");
const resultsEl = document.getElementById("results");
const bgEl = document.getElementById("bg");

let selectedFiles = [];
let pendingPath = null;
let packCharts = [];
let activeChart = null;

function isRelevantFile(file) {
    const name = file.name || file.fileName || "";
    const lower = name.toLowerCase();
    return lower.endsWith(".osu")
        || lower.endsWith(".mc")
        || lower.endsWith(".mcz")
        || lower.endsWith(".osz")
        || lower.endsWith(".jpg")
        || lower.endsWith(".jpeg")
        || lower.endsWith(".png");
}

function formatBytes(bytes) {
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

function setFileList(files) {
    const list = Array.from(files || []).filter(isRelevantFile);
    pendingPath = null;
    selectedFiles = list;
    if (list.length) {
        const chartCount = list.filter((f) => /\.(osu|mc|osz|mcz)$/i.test(f.name)).length;
        fileInfo.textContent = `${list.length} 个文件（${chartCount} 张谱面）`;
        btnAnalyze.disabled = false;
        resetAnalysisView();
    } else {
        selectedFiles = [];
        fileInfo.textContent = "尚未选择文件";
        btnAnalyze.disabled = true;
    }
}

function setPendingPath(path) {
    pendingPath = path;
    selectedFiles = [];
    const name = String(path || "").split(/[\\/]/).filter(Boolean).pop() || path;
    fileInfo.textContent = `已选择：${name}`;
    btnAnalyze.disabled = false;
    resetAnalysisView();
}

function resetAnalysisView() {
    packCharts = [];
    activeChart = null;
    chartPicker.hidden = true;
    resultsEl.hidden = true;
    setBackground(null);
}

function readFileAsBase64(file) {
    return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => {
            const result = reader.result;
            const base64 = String(result).split(",")[1] || String(result);
            resolve(base64);
        };
        reader.onerror = () => reject(new Error("读取文件失败"));
        reader.readAsDataURL(file);
    });
}

function readOptions() {
    const odRaw = document.getElementById("opt-od").value.trim();
    let od = null;
    if (odRaw) {
        od = odRaw === "HR" || odRaw === "EZ" ? odRaw : Number(odRaw);
    }
    return {
        algorithm: document.getElementById("opt-algorithm").value,
        od,
        rate: Number(document.getElementById("opt-rate").value) || 1,
        cvt: document.getElementById("opt-cvt").value.trim() || null,
        ett: document.getElementById("opt-ett").checked,
        interlude: document.getElementById("opt-interlude").checked,
        pp: document.getElementById("opt-pp").checked,
        analyzeLn: document.getElementById("opt-analyze-ln").checked,
        etternaVersion: document.getElementById("opt-etterna").value,
    };
}

function starColor(star) {
    if (star < 2) return "#4bb3fd";
    if (star < 4) return "#7cf7c1";
    if (star < 6) return "#d3f557";
    if (star < 8) return "#f94d79";
    return "#b64cc1";
}

function setBackground(dataUrl) {
    bgEl.style.backgroundImage = dataUrl ? `url("${dataUrl}")` : "";
}

function badgeRow(items) {
    const row = document.getElementById("badge-row");
    row.innerHTML = "";
    for (const item of items) {
        if (!item || !item.value) continue;
        const badge = document.createElement("span");
        badge.className = "badge";
        if (item.accent) badge.classList.add("accent");
        badge.textContent = `${item.label}: ${item.value}`;
        row.appendChild(badge);
    }
}

function renderPatterns(clusters) {
    const list = document.getElementById("pattern-list");
    const section = document.getElementById("section-pattern");
    list.innerHTML = "";
    if (!Array.isArray(clusters) || !clusters.length) {
        section.hidden = true;
        return;
    }
    section.hidden = false;
    const maxAmount = Math.max(...clusters.map((c) => Number(c.Amount) || 0), 1);
    for (const cluster of clusters.slice(0, 6)) {
        const amount = Number(cluster.Amount) || 0;
        const bpm = cluster.BPM ?? null;
        const row = document.createElement("div");
        row.className = "bar-row";
        const name = document.createElement("div");
        name.className = "bar-name";
        name.textContent = cluster.Pattern || "-";
        const track = document.createElement("div");
        track.className = "bar-track";
        const fill = document.createElement("div");
        fill.className = "bar-fill";
        fill.style.width = `${Math.max(1, (amount / maxAmount) * 100).toFixed(1)}%`;
        track.appendChild(fill);
        const value = document.createElement("div");
        value.className = "bar-value";
        value.textContent = bpm !== null ? `${amount} · ${bpm}` : `${amount}`;
        row.append(name, track, value);
        list.appendChild(row);
    }
}

function renderEtterna(result) {
    const section = document.getElementById("section-ett");
    const list = document.getElementById("ett-list");
    list.innerHTML = "";
    if (!result?.ettResult?.values) {
        section.hidden = true;
        return;
    }
    section.hidden = false;
    const order = ["Stream", "Jumpstream", "Handstream", "Stamina", "JackSpeed", "Chordjack", "Technical", "Overall"];
    for (const skill of order) {
        const value = Number(result.ettResult.values[skill]);
        if (!Number.isFinite(value)) continue;
        const row = document.createElement("div");
        row.className = "bar-row";
        const name = document.createElement("div");
        name.className = "bar-name";
        name.textContent = skill;
        const track = document.createElement("div");
        track.className = "bar-track";
        const fill = document.createElement("div");
        fill.className = "bar-fill";
        fill.style.width = `${Math.min(100, (value / 45) * 100).toFixed(1)}%`;
        track.appendChild(fill);
        const val = document.createElement("div");
        val.className = "bar-value";
        val.textContent = value.toFixed(2);
        row.append(name, track, val);
        list.appendChild(row);
    }
}

function renderWarnings(result) {
    const section = document.getElementById("section-warnings");
    const warningsEl = document.getElementById("warnings");
    const warnings = [result?.patternError, result?.ettError, result?.interludeError].filter(Boolean);
    if (warnings.length) {
        section.hidden = false;
        warningsEl.textContent = warnings.join("\n");
    } else {
        section.hidden = true;
    }
}

function renderChart(chart) {
    activeChart = chart;
    const r = chart.result;

    if (chart.bgData && chart.bgMime) {
        setBackground(`data:${chart.bgMime};base64,${chart.bgData}`);
    } else if (chart.bgUrl) {
        setBackground(chart.bgUrl);
    } else {
        setBackground(null);
    }

    const star = Number.isFinite(Number(chart.star)) ? Number(chart.star) : null;
    const starEl = document.getElementById("result-star");
    if (star !== null) {
        starEl.textContent = star.toFixed(2);
        starEl.style.color = starColor(star);
    } else {
        starEl.textContent = chart.error ? "!" : "-";
        starEl.style.color = chart.error ? "#ff8aa8" : "#7cf7c1";
    }

    document.getElementById("result-title").textContent = chart.title || chart.fileName;
    const metaParts = [chart.artist, chart.creator, chart.version].filter(Boolean);
    document.getElementById("result-sub").textContent = metaParts.join(" · ") || chart.fileName;

    document.getElementById("result-estdiff").textContent = chart.estDiff || "-";
    document.getElementById("result-keys").textContent = chart.keys ? `${chart.keys}K` : "-";
    document.getElementById("result-ln").textContent = Number.isFinite(Number(r?.lnRatio))
        ? `${(Number(r.lnRatio) * 100).toFixed(1)}%`
        : "-";
    document.getElementById("result-sunny").textContent = Number.isFinite(Number(r?.sunnyStar))
        ? Number(r.sunnyStar).toFixed(2)
        : "-";

    badgeRow([
        { label: "格式", value: r?.format === "malody" ? "Malody" : "osu" },
        { label: "算法", value: r?.algorithm || chart.result?.algorithm },
        { label: "模式", value: chart.modeTag || r?.modeTag, accent: true },
        { label: "键型", value: r?.category },
        { label: "6K 常数", value: r?.sixKConst !== null && r?.sixKConst !== undefined ? Number(r.sixKConst).toFixed(2) : "" },
    ]);

    renderPatterns(r?.patternTopFiveClusters);
    renderEtterna(r);

    const interludeSection = document.getElementById("section-interlude");
    if (Number.isFinite(Number(r?.interludeStar))) {
        interludeSection.hidden = false;
        document.getElementById("interlude-value").textContent = Number(r.interludeStar).toFixed(2);
    } else {
        interludeSection.hidden = true;
    }

    renderWarnings(r);
    resultsEl.hidden = false;
    updateActiveRow();
}

function updateActiveRow() {
    for (const row of chartList.children) {
        row.classList.toggle("active", Number(row.dataset.index) === packCharts.indexOf(activeChart));
    }
}

function renderChartList() {
    chartList.innerHTML = "";
    packCharts.forEach((chart, index) => {
        const row = document.createElement("div");
        row.className = "chart-row";
        row.dataset.index = String(index);
        const no = document.createElement("span");
        no.className = "chart-index";
        no.textContent = String(index + 1).padStart(2, "0");
        const name = document.createElement("span");
        name.className = "chart-name";
        const version = chart.version ? ` [${chart.version}]` : "";
        name.textContent = `${chart.title}${version}`;
        const star = document.createElement("span");
        star.className = "chart-star";
        star.textContent = Number.isFinite(Number(chart.star)) ? Number(chart.star).toFixed(2) : chart.error ? "失败" : "-";
        row.append(no, name, star);
        row.addEventListener("click", () => {
            if (!chart.error) {
                renderChart(chart);
            }
        });
        chartList.appendChild(row);
    });
    chartPicker.hidden = packCharts.length <= 1;
}

async function analyzeAll() {
    if (!selectedFiles.length) return;
    btnAnalyze.disabled = true;
    fileInfo.textContent = "分析中...";
    chartPicker.hidden = true;
    resultsEl.hidden = true;

    try {
        const files = [];
        for (const file of selectedFiles) {
            const base64 = await readFileAsBase64(file);
            files.push({ name: file.name, base64 });
        }
        const response = await fetch("/api/analyze-pack", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ files, options: readOptions() }),
        });
        const payload = await response.json();
        if (!payload.ok) {
            throw new Error(payload.error || "分析失败");
        }
        packCharts = payload.charts || [];
        if (!packCharts.length) {
            throw new Error("没有可分析的谱面");
        }
        renderChartList();
        const firstOk = packCharts.find((c) => !c.error) || packCharts[0];
        if (firstOk.error) {
            renderChart(firstOk);
        } else {
            renderChart(firstOk);
        }
        fileInfo.textContent = `共 ${packCharts.length} 张谱面`;
    } catch (err) {
        fileInfo.textContent = `错误: ${err?.message || err}`;
        chartPicker.hidden = true;
        resultsEl.hidden = true;
    } finally {
        btnAnalyze.disabled = false;
    }
}

async function pickNative(kind) {
    fileInfo.textContent = "正在打开选择窗口...";

    try {
        const response = await fetch(`/api/pick-${kind}`, { method: "POST" });
        const payload = await response.json();
        if (!payload.ok || !payload.path) {
            throw new Error(payload.error || "没有选择任何路径");
        }
        setPendingPath(payload.path);
    } catch (err) {
        fileInfo.textContent = `选择失败: ${err?.message || err}`;
    }
}

btnAnalyze.addEventListener("click", () => {
    if (pendingPath) {
        runPathAnalysis(pendingPath);
    } else if (selectedFiles.length) {
        analyzeAll();
    }
});

async function runPathAnalysis(path) {
    btnAnalyze.disabled = true;
    fileInfo.textContent = "分析中...";
    chartPicker.hidden = true;
    resultsEl.hidden = true;

    try {
        const response = await fetch("/api/analyze-path", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ path, options: readOptions() }),
        });
        const payload = await response.json();
        if (!payload.ok) {
            throw new Error(payload.error || "分析失败");
        }
        packCharts = payload.charts || [];
        if (!packCharts.length) {
            throw new Error("没有可分析的谱面");
        }
        renderChartList();
        const firstOk = packCharts.find((c) => !c.error) || packCharts[0];
        renderChart(firstOk);
        fileInfo.textContent = `共 ${packCharts.length} 张谱面`;
    } catch (err) {
        fileInfo.textContent = `错误: ${err?.message || err}`;
        chartPicker.hidden = true;
        resultsEl.hidden = true;
    } finally {
        btnAnalyze.disabled = false;
    }
}

["dragenter", "dragover"].forEach((type) => {
    dropzone.addEventListener(type, (event) => {
        event.preventDefault();
        dropzone.classList.add("dragover");
    });
});
["dragleave", "drop"].forEach((type) => {
    dropzone.addEventListener(type, (event) => {
        event.preventDefault();
        dropzone.classList.remove("dragover");
    });
});
dropzone.addEventListener("drop", (event) => {
    const files = event.dataTransfer?.files;
    if (files?.length) {
        setFileList(files);
    }
});

dropzone.addEventListener("click", () => pickNative("file"));
dropzone.addEventListener("keydown", (event) => {
    if (event.key === "Enter" || event.key === " ") {
        event.preventDefault();
        pickNative("file");
    }
});

setFileList([]);
