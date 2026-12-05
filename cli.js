#!/usr/bin/env node

import { analyzeFile } from "./lib/analyze.js";

const HELP = `mania-map-analyser

Standalone 4K mania difficulty & key-pattern analyser.
Reads osu!mania (.osu) and Malody (.mc/.mcz) charts.

Usage:
  node cli.js <chart-file> [options]

Options:
  --algo <name>         Estimator: Mixed, Sunny, Daniel, Azusa, Roxy, Companella
                        (default: Mixed)
  --od <value|HR|EZ>    Override Overall Difficulty
  --rate <number>       Speed rate multiplier (default: 1)
  --cvt <flags>         Mod conversion flags, e.g. IN, HO
  --ett                 Also compute Etterna MinaCalc MSD (WASM)
  --interlude           Also compute Interlude star
  --pp                  Also compute Rework PP metrics
  --analyze-ln          Analyse LN percentage breakdown
  --extended            Enable extended estimation range
  --always-ln           Always show LN difficulty
  --etterna <version>   Etterna version (default: 0.72.3)
  --json                Print JSON only
  -h, --help            Show this help
`;

function readArgs(argv) {
    const args = { files: [], options: {} };
    for (let i = 0; i < argv.length; i += 1) {
        const arg = argv[i];
        if (arg === "-h" || arg === "--help") {
            args.help = true;
        } else if (arg === "--json") {
            args.json = true;
        } else if (arg === "--ett") {
            args.options.ett = true;
        } else if (arg === "--interlude") {
            args.options.interlude = true;
        } else if (arg === "--pp") {
            args.options.pp = true;
        } else if (arg === "--analyze-ln") {
            args.options.analyzeLn = true;
        } else if (arg === "--extended") {
            args.options.extended = true;
        } else if (arg === "--always-ln") {
            args.options.alwaysLn = true;
        } else if (arg === "--algo" || arg === "--od" || arg === "--rate"
            || arg === "--cvt" || arg === "--etterna") {
            args.options[{
                "--algo": "algorithm",
                "--od": "od",
                "--rate": "rate",
                "--cvt": "cvt",
                "--etterna": "etternaVersion",
            }[arg]] = argv[i + 1];
            i += 1;
        } else if (arg.startsWith("-")) {
            throw new Error(`Unknown option: ${arg}`);
        } else {
            args.files.push(arg);
        }
    }
    return args;
}

function formatNumber(value, digits = 2) {
    if (value === null || value === undefined || Number.isNaN(Number(value))) {
        return "-";
    }
    return Number(value).toFixed(digits);
}

function formatResult(result) {
    const lines = [];
    lines.push("=== Mania Map Analysis ===");
    lines.push(`File        : ${result.metadata?.title || result.metadata?.Title || "(untitled)"}`);
    lines.push(`Artist      : ${result.metadata?.artist || result.metadata?.Artist || "-"}`);
    lines.push(`Creator     : ${result.metadata?.creator || result.metadata?.Creator || "-"}`);
    lines.push(`Format      : ${result.format}`);
    lines.push(`Keys        : ${result.keys}K`);
    lines.push(`Algorithm   : ${result.algorithm || "-"}`);
    lines.push(`Star        : ${formatNumber(result.star)}`);
    lines.push(`Sunny SR    : ${formatNumber(result.sunnyStar)}`);
    lines.push(`Est. Diff   : ${result.estDiff || "-"}`);
    lines.push(`Numeric Diff: ${formatNumber(result.numericDifficulty)}`);
    lines.push(`LN Ratio    : ${formatNumber(result.lnRatio, 4)}`);
    lines.push(`Mode Tag    : ${result.modeTag || "-"}`);
    lines.push(`Category    : ${result.category || "-"}`);
    if (result.sixKConst !== null && result.sixKConst !== undefined) {
        lines.push(`6K Constant : ${formatNumber(result.sixKConst)}`);
    }
    if (result.interludeStar !== null && result.interludeStar !== undefined
        && Number.isFinite(Number(result.interludeStar))) {
        lines.push(`Interlude SR: ${formatNumber(result.interludeStar)}`);
    }

    if (result.ettResult?.values) {
        lines.push("Etterna MSD :");
        const order = ["Stream", "Jumpstream", "Handstream", "Stamina", "JackSpeed", "Chordjack", "Technical", "Overall"];
        for (const skill of order) {
            const value = Number(result.ettResult.values[skill]);
            if (Number.isFinite(value)) {
                lines.push(`  ${skill.padEnd(10)}: ${formatNumber(value)}`);
            }
        }
    }

    if (result.patternTopFiveClusters?.length) {
        lines.push("Top Patterns:");
        for (const cluster of result.patternTopFiveClusters) {
            const name = cluster.Pattern || "-";
            const amount = cluster.Amount ?? "-";
            const bpm = cluster.BPM ?? "-";
            lines.push(`  ${name}  x${amount}  ${bpm !== "-" ? `${bpm} BPM` : ""}`.trim());
        }
    }

    const errors = [result.patternError, result.ettError, result.interludeError]
        .filter(Boolean);
    if (errors.length) {
        lines.push("Warnings:");
        for (const err of errors) {
            lines.push(`  - ${err}`);
        }
    }

    return lines.join("\n");
}

async function main() {
    const rawArgs = process.argv.slice(2);
    let args;
    try {
        args = readArgs(rawArgs);
    } catch (err) {
        console.error(err.message);
        console.error(HELP);
        process.exitCode = 2;
        return;
    }

    if (args.help || !args.files.length) {
        console.log(HELP);
        return;
    }

    for (const file of args.files) {
        try {
            const result = await analyzeFile(file, args.options);
            if (args.json) {
                console.log(JSON.stringify(result, null, 2));
            } else {
                console.log(formatResult(result));
                console.log("");
            }
        } catch (err) {
            if (args.json) {
                console.log(JSON.stringify({ file, error: String(err?.message || err) }));
            } else {
                console.error(`Failed to analyse ${file}: ${err?.message || err}`);
            }
            process.exitCode = 1;
        }
    }
}

main();

