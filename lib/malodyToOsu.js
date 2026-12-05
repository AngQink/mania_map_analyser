// Convert a Malody .mc chart (JSON) into an osu!mania .osu text document.
// The existing analysis pipeline only understands osu text, so Malody is
// normalised here before being handed to the shared pipeline.

function beatToValue(beat) {
    if (Array.isArray(beat)) {
        if (beat.length >= 3) {
            return Number(beat[0]) + Number(beat[1]) / Number(beat[2]);
        }
        return Number(beat[0] ?? 0);
    }
    return Number(beat ?? 0);
}

function msPerBeat(bpm) {
    return 60000 / bpm;
}

function safeText(value) {
    return String(value ?? "").replace(/[\r\n]/g, " ").trim();
}

function buildTimingPoints(timeList) {
    const timing = [];
    for (const tp of Array.isArray(timeList) ? timeList : []) {
        if (!tp || !Array.isArray(tp.beat)) {
            continue;
        }
        const bpm = Number(tp.bpm);
        if (!Number.isFinite(bpm) || bpm <= 0) {
            continue;
        }
        timing.push({ beat: beatToValue(tp.beat), bpm });
    }

    timing.sort((a, b) => a.beat - b.beat);
    if (!timing.length) {
        timing.push({ beat: 0, bpm: 120 });
    }
    if (timing[0].beat > 0) {
        timing.unshift({ beat: 0, bpm: timing[0].bpm });
    }
    return timing;
}

function buildBeatToMs(timing, audioOffset) {
    return function beatToMs(beatValue) {
        let ms = audioOffset;
        let i = 1;
        for (; i < timing.length; i += 1) {
            if (timing[i].beat >= beatValue) {
                break;
            }
            const prev = timing[i - 1];
            const curr = timing[i];
            ms += msPerBeat(prev.bpm) * (curr.beat - prev.beat);
        }
        const prev = timing[i - 1];
        ms += msPerBeat(prev.bpm) * (beatValue - prev.beat);
        return Math.round(ms);
    };
}

function columnToX(column, keys) {
    return Math.round((column + 0.5) * 512 / keys);
}

function buildHitObjects(noteList, keys, beatToMs) {
    const objects = [];
    for (const note of Array.isArray(noteList) ? noteList : []) {
        if (!note || Number(note.type) === 1) {
            // type 1 is the audio/song entry, not a playable note.
            continue;
        }
        if (!Array.isArray(note.beat) || note.beat.length < 3) {
            continue;
        }

        const column = Number(note.column);
        if (!Number.isFinite(column) || column < 0 || column >= keys) {
            continue;
        }

        const start = beatToMs(beatToValue(note.beat));
        const x = columnToX(column, keys);
        const hasEnd = Array.isArray(note.endbeat) && note.endbeat.length >= 3;

        if (hasEnd) {
            const end = beatToMs(beatToValue(note.endbeat));
            objects.push({ x, time: start, endTime: Math.max(end, start + 1), hold: true });
        } else {
            objects.push({ x, time: start, endTime: 0, hold: false });
        }
    }

    objects.sort((a, b) => {
        if (a.time !== b.time) {
            return a.time - b.time;
        }
        return a.x - b.x;
    });
    return objects;
}

function formatOsuText({ title, artist, creator, version, keys, od, timing, objects }) {
    const lines = [];
    lines.push("osu file format v14");
    lines.push("");
    lines.push("[General]");
    lines.push("AudioFilename: audio.mp3");
    lines.push("AudioLeadIn: 0");
    lines.push("PreviewTime: -1");
    lines.push("Countdown: 0");
    lines.push("SampleSet: Soft");
    lines.push("StackLeniency: 0.7");
    lines.push("Mode: 3");
    lines.push("LetterboxInBreaks: 0");
    lines.push("SpecialStyle: 0");
    lines.push("WidescreenStoryboard: 0");
    lines.push("");
    lines.push("[Metadata]");
    lines.push(`Title:${safeText(title)}`);
    lines.push(`Artist:${safeText(artist)}`);
    lines.push(`Creator:${safeText(creator)}`);
    lines.push(`Version:${safeText(version)}`);
    lines.push("Source:Malody");
    lines.push("Tags:");
    lines.push("BeatmapID:0");
    lines.push("BeatmapSetID:-1");
    lines.push("");
    lines.push("[Difficulty]");
    lines.push(`HPDrainRate:${od}`);
    lines.push(`CircleSize:${keys}`);
    lines.push(`OverallDifficulty:${od}`);
    lines.push("ApproachRate:5");
    lines.push("SliderMultiplier:1.4");
    lines.push("SliderTickRate:1");
    lines.push("");
    lines.push("[TimingPoints]");
    for (const tp of timing) {
        const beatLength = msPerBeat(tp.bpm);
        lines.push(`${tp.time},${beatLength.toFixed(6)},4,2,1,60,1,0`);
    }
    lines.push("");
    lines.push("[HitObjects]");
    for (const obj of objects) {
        if (obj.hold) {
            lines.push(`${obj.x},192,${obj.time},128,0,${obj.endTime}:0:0:0:0:`);
        } else {
            lines.push(`${obj.x},192,${obj.time},1,0,0:0:0:0:`);
        }
    }
    lines.push("");
    return lines.join("\r\n");
}

export function malodyToOsu(mc, { od = 8 } = {}) {
    if (!mc || typeof mc !== "object" || Array.isArray(mc)) {
        throw new Error("Malody chart must be a JSON object");
    }

    const meta = mc.meta && typeof mc.meta === "object" ? mc.meta : {};
    if (Number(meta.mode) !== 0) {
        throw new Error(`Unsupported Malody mode: ${meta.mode ?? "unknown"} (only Key mode 0 is supported)`);
    }

    const modeExt = meta.mode_ext && typeof meta.mode_ext === "object" ? meta.mode_ext : {};
    const keys = Number(modeExt.column ?? modeExt.Keymode ?? 4);
    if (!Number.isFinite(keys) || keys < 1) {
        throw new Error(`Invalid Malody key count: ${modeExt.column}`);
    }

    const song = meta.song && typeof meta.song === "object" ? meta.song : {};
    const title = song.title || song.titleorg || "Untitled";
    const artist = song.artist || song.artistorg || "Unknown";
    const creator = meta.creator || "Unknown";
    const version = meta.version || "Normal";

    const timing = buildTimingPoints(mc.time);
    const noteList = Array.isArray(mc.note) ? mc.note : [];
    const audioNote = noteList.find((note) => note && Number(note.type) === 1);
    const audioOffset = audioNote ? -Number(audioNote.offset || 0) : 0;
    const beatToMs = buildBeatToMs(timing, audioOffset);
    const osuTiming = timing.map((tp) => ({ time: beatToMs(tp.beat), bpm: tp.bpm }));
    const objects = buildHitObjects(noteList, keys, beatToMs);

    if (!objects.length) {
        throw new Error("Malody chart has no playable notes");
    }

    const rawOsu = formatOsuText({
        title,
        artist,
        creator,
        version,
        keys: Math.trunc(keys),
        od: Number.isFinite(Number(od)) ? Math.trunc(Number(od)) : 8,
        timing: osuTiming,
        objects,
    });

    return {
        rawOsu,
        meta: {
            title: safeText(title),
            artist: safeText(artist),
            creator: safeText(creator),
            version: safeText(version),
            keys: Math.trunc(keys),
        },
    };
}
