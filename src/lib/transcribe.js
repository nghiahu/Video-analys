import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { WORKSPACE_ROOT, METADATA_DIR, TMP_DIR } from './utils.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const WHISPER_SCRIPT = path.resolve(__dirname, '..', 'scripts', 'whisper_transcribe.py');

function findWhisperPython() {
  const candidates = [];
  if (process.env.PYTHON_BIN) candidates.push({ cmd: process.env.PYTHON_BIN, args: [] });
  if (process.platform === 'win32') {
    const w = spawnSync('where', ['python'], { encoding: 'utf8' });
    if (w.status === 0 && w.stdout) {
      for (const line of w.stdout.split(/\r?\n/)) {
        const p = line.trim();
        if (p) candidates.push({ cmd: p, args: [] });
      }
    }
    candidates.push({ cmd: 'py', args: ['-3'] });
  } else {
    candidates.push({ cmd: 'python3', args: [] }, { cmd: 'python', args: [] });
  }
  const seen = new Set();
  for (const c of candidates) {
    const key = `${c.cmd}|${c.args.join(' ')}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const probe = spawnSync(c.cmd, [...c.args, '-c', 'import faster_whisper'], { encoding: 'utf8' });
    if (probe.status === 0) return c;
  }
  return { cmd: 'python', args: [] };
}

function toSrtTime(sec) {
  const msTotal = Math.max(0, Math.round(sec * 1000));
  const h = Math.floor(msTotal / 3600000);
  const m = Math.floor((msTotal % 3600000) / 60000);
  const s = Math.floor((msTotal % 60000) / 1000);
  const ms = msTotal % 1000;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')},${String(ms).padStart(3, '0')}`;
}

function parseSrtTime(tc) {
  const m = String(tc).trim().match(/^(\d{2}):(\d{2}):(\d{2})[,.](\d{3})$/);
  if (!m) return 0;
  return Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]) + Number(m[4]) / 1000;
}

export function buildSrtFromTranscript(transcript) {
  return (transcript.segments || [])
    .map((s, idx) => `${idx + 1}\n${toSrtTime(s.start)} --> ${toSrtTime(s.end)}\n${s.text}\n`)
    .join('\n');
}

export function parseSrtFile(srtPath) {
  const raw = fs.readFileSync(srtPath, 'utf8').replace(/\r\n/g, '\n');
  const blocks = raw.split(/\n{2,}/).map((b) => b.trim()).filter(Boolean);
  const segments = [];
  const words = [];

  for (const blk of blocks) {
    const lines = blk.split('\n').map((l) => l.trim()).filter(Boolean);
    const timeIdx = lines.findIndex((l) => l.includes('-->'));
    if (timeIdx < 0) continue;
    const [a, b] = lines[timeIdx].split('-->').map((x) => parseSrtTime(x));
    const text = lines.slice(timeIdx + 1).join(' ').replace(/<[^>]+>/g, '').trim();
    if (!text) continue;

    // Phân bổ ước lượng mốc từ trong phạm vi câu nếu nhập từ SRT thuần
    const tokens = text.split(/\s+/).filter(Boolean);
    const dur = Math.max(0.1, b - a);
    const step = dur / Math.max(1, tokens.length);
    const segWords = tokens.map((tok, i) => ({
      text: tok,
      start: Number((a + i * step).toFixed(3)),
      end: Number((a + (i + 1) * step).toFixed(3)),
    }));
    words.push(...segWords);
    segments.push({
      id: segments.length + 1,
      start: Number(a.toFixed(3)),
      end: Number(b.toFixed(3)),
      text,
      words: segWords,
    });
  }

  return {
    language: 'vi',
    source: 'subtitle_file',
    segments,
    words,
  };
}

export function transcribeVideo(videoId, { model = 'small', language = 'vi', srtPath = null } = {}) {
  const metaDir = path.join(METADATA_DIR, videoId);
  if (!fs.existsSync(metaDir)) {
    throw new Error(`Metadata directory not found for video_id "${videoId}". Run prepare first.`);
  }

  const outJsonPath = path.join(metaDir, 'transcript.json');
  const outSrtPath = path.join(metaDir, 'transcript.srt');

  if (srtPath) {
    const absSrt = path.resolve(WORKSPACE_ROOT, srtPath);
    if (!fs.existsSync(absSrt)) {
      throw new Error(`SRT file not found: ${absSrt}`);
    }
    const transcript = parseSrtFile(absSrt);
    fs.writeFileSync(outJsonPath, JSON.stringify(transcript, null, 2) + '\n', 'utf8');
    fs.writeFileSync(outSrtPath, buildSrtFromTranscript(transcript), 'utf8');
    return {
      video_id: videoId,
      source: 'subtitle_file',
      segments: transcript.segments.length,
      words: transcript.words.length,
      transcript_json: outJsonPath,
      transcript_srt: outSrtPath,
    };
  }

  const manifestPath = path.join(metaDir, 'processing.json');
  if (!fs.existsSync(manifestPath)) {
    throw new Error(`processing.json not found for "${videoId}".`);
  }
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  const sourcePath = path.resolve(WORKSPACE_ROOT, manifest.source_path);
  if (!fs.existsSync(sourcePath)) {
    throw new Error(`Source video not found: ${sourcePath}`);
  }

  // Tách audio 16kHz mono wav tạm bằng ffmpeg để whisper chạy nhanh nhất
  const tmpDir = path.join(TMP_DIR, videoId);
  fs.mkdirSync(tmpDir, { recursive: true });
  const wavPath = path.join(tmpDir, 'audio_16k.wav');
  const ffRes = spawnSync(
    'ffmpeg',
    ['-y', '-v', 'error', '-i', sourcePath, '-vn', '-ac', '1', '-ar', '16000', '-c:a', 'pcm_s16le', wavPath],
    { encoding: 'utf8', maxBuffer: 20 * 1024 * 1024 }
  );
  if (ffRes.status !== 0) {
    throw new Error(`Failed to extract audio for transcription: ${ffRes.stderr}`);
  }

  const py = findWhisperPython();
  const pyRes = spawnSync(
    py.cmd,
    [...py.args, WHISPER_SCRIPT, wavPath, '--model', model, '--language', language, '--out', outJsonPath],
    { encoding: 'utf8', maxBuffer: 50 * 1024 * 1024 }
  );

  // Dọn file wav tạm ngay sau khi chạy xong
  if (fs.existsSync(wavPath)) {
    fs.rmSync(wavPath, { force: true });
  }

  if (pyRes.status !== 0) {
    throw new Error(`Python transcribe failed (exit ${pyRes.status}): ${pyRes.stderr || pyRes.stdout}`);
  }

  const transcript = JSON.parse(fs.readFileSync(outJsonPath, 'utf8'));
  fs.writeFileSync(outSrtPath, buildSrtFromTranscript(transcript), 'utf8');

  return {
    video_id: videoId,
    source: transcript.source,
    model: transcript.model,
    language: transcript.language,
    segments: transcript.segments.length,
    words: transcript.words.length,
    transcript_json: outJsonPath,
    transcript_srt: outSrtPath,
  };
}
