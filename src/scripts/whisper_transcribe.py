import argparse
import json
import sys
from pathlib import Path

def main():
    parser = argparse.ArgumentParser(description="Transcribe audio/video with word timestamps using faster-whisper")
    parser.add_argument("input", help="Path to video or audio file")
    parser.add_argument("--model", default="small", help="Whisper model size (tiny, base, small, medium, large-v3)")
    parser.add_argument("--language", default="vi", help="Language code (e.g., vi, en)")
    parser.add_argument("--device", default="auto", help="Compute device (auto, cpu, cuda)")
    parser.add_argument("--out", required=True, help="Output JSON file path")
    args = parser.parse_args()

    try:
        from faster_whisper import WhisperModel
    except ImportError:
        print("ERROR: faster-whisper is not installed. Run: pip install faster-whisper", file=sys.stderr)
        sys.exit(2)

    lang = None if args.language == "auto" else args.language

    def run_with_device(device: str):
        model = WhisperModel(args.model, device=device, compute_type="int8")
        segments_iter, info = model.transcribe(
            args.input,
            language=lang,
            word_timestamps=True,
            vad_filter=True,
            vad_parameters=dict(min_silence_duration_ms=500),
        )
        segments_out = []
        words_out = []
        for idx, seg in enumerate(segments_iter, start=1):
            seg_words = []
            if seg.words:
                for w in seg.words:
                    word_obj = {
                        "text": w.word.strip(),
                        "start": round(float(w.start), 3),
                        "end": round(float(w.end), 3),
                    }
                    if word_obj["text"]:
                        seg_words.append(word_obj)
                        words_out.append(word_obj)
            segments_out.append({
                "id": idx,
                "start": round(float(seg.start), 3),
                "end": round(float(seg.end), 3),
                "text": seg.text.strip(),
                "words": seg_words,
            })
        return info, segments_out, words_out

    try:
        info, segments_out, words_out = run_with_device(args.device)
    except Exception as exc:
        if args.device == "cpu":
            raise
        print(f"WARN: {args.device} inference failed ({exc}), retrying on CPU...", file=sys.stderr)
        info, segments_out, words_out = run_with_device("cpu")

    result = {
        "language": info.language,
        "language_probability": round(float(info.language_probability), 3),
        "duration_sec": round(float(info.duration), 3),
        "model": args.model,
        "source": "asr_faster_whisper",
        "segments": segments_out,
        "words": words_out,
    }

    out_path = Path(args.out)
    out_path.parent.mkdir(parents=True, exist_ok=True)
    out_path.write_text(json.dumps(result, ensure_ascii=False, indent=2), encoding="utf-8")
    print(json.dumps({
        "ok": True,
        "segments": len(segments_out),
        "words": len(words_out),
        "language": info.language,
        "out": str(out_path),
    }, ensure_ascii=False))

if __name__ == "__main__":
    main()
