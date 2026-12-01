# Video Analysis CLI (`storage-edit`)

Công cụ CLI cục bộ giúp chuẩn hóa, trích xuất tín hiệu kỹ thuật và xây dựng kho metadata thuần Markdown (`summary.md`, `clips.md`, `INDEX.md`, `TOPICS.md`) cho các file video trong `videos/`. Được thiết kế để **AI Agent** (Antigravity, Claude, v.v.) và người dựng phim (editor) phối hợp phân tích nội dung video và truy xuất footage nhanh chóng, chính xác.

---

## Tính năng chính

- **Quét kho & chống trùng lặp:** Tự động kiểm tra trạng thái các file trong `videos/`, tính `sha256` để chặn phân tích trùng nội dung.
- **Trích xuất tín hiệu kỹ thuật (`ffmpeg` / `ffprobe`):** Tự động lấy thông số file, phát hiện điểm chuyển cảnh (`scdet`) và khoảng lặng (`silencedetect`) làm mốc tham chiếu.
- **Chia chunk thông minh:**
  - Video nhẹ (`≤ 20 MB` và `≤ 10 phút`): đọc trực tiếp (`direct`).
  - Video lớn/dài hơn: tự động tạo các đoạn proxy `480p` (`8 fps`, audio mono `48k`) quanh mốc ~`5 phút`, ưu tiên cắt tại điểm chuyển cảnh hoặc khoảng lặng và giữ **3 giây overlap** ở đầu/cuối mỗi đoạn.
- **Bóc tách lời thoại tùy chọn (ASR / Subtitle):** Hỗ trợ chạy `faster-whisper` (`transcribe`) để xuất `transcript.json` (có mốc thời gian từng từ) và `transcript.srt`, hoặc nhập từ file `.srt` có sẵn.
- **Kiểm tra hợp lệ & đồng bộ chỉ mục:** Xác thực cấu trúc YAML/Markdown, kiểm tra timecode, khử trùng lặp và tự động tái tạo `metadata/INDEX.md` cùng `metadata/TOPICS.md`.
- **Tìm kiếm footage đa bộ lọc:** Truy vấn nhanh từng segment theo chủ đề, vai trò dựng phim (`hook`, `b_roll`, `key_quote`, `demo`...), từ khóa, độ khả dụng hoặc tìm toàn văn.

---

## Yêu cầu hệ thống

- **Node.js** (hỗ trợ ES Modules)
- **FFmpeg & FFprobe** (đã cài đặt và nằm trong `PATH` hệ thống)
- *(Tùy chọn)* **Python 3 + `faster-whisper`**: Chỉ cần khi muốn dùng lệnh `transcribe` hoặc cờ `--transcribe` (ví dụ khi kết hợp với AI không tự nghe trực tiếp audio, hoặc khi cần xuất phụ đề `.srt` và word-level timestamps).
  ```bash
  pip install faster-whisper
  ```
  > Nếu cài `faster-whisper` trong môi trường ảo (venv/conda), có thể chỉ định qua biến môi trường `PYTHON_BIN`.

---

## Cấu trúc thư mục

```text
Video-analysis/
├── videos/                              # Thư mục chứa video gốc (.mp4, .mov, .mkv, .avi, .webm, .m4v, .mts, .mxf)
├── metadata/
│   ├── INDEX.md                         # [Derived] Mục lục toàn bộ kho video (tự sinh bằng `sync`)
│   ├── TOPICS.md                        # [Derived] Chỉ mục ngược chủ đề/concept -> segment (tự sinh bằng `sync`)
│   └── <video_id>/
│       ├── processing.json              # Manifest: fingerprint sha256, tín hiệu scdet/silence, trạng thái
│       ├── summary.md                   # [Source of Truth] Thông số kỹ thuật (YAML) & tổng quan video
│       ├── clips.md                     # [Source of Truth] Danh sách các segment chi tiết (hoặc clips_pXX.md)
│       ├── transcript.json              # [Optional] Lời thoại + word-level timestamps
│       └── transcript.srt               # [Optional] Phụ đề chuẩn SRT
├── knowledges/
│   └── video-analysis-schema.md         # Quy chuẩn cấu trúc metadata (v2)
├── .agents/skills/analyze-video/
│   └── SKILL.md                         # Hướng dẫn quy trình chuẩn cho AI Agent
├── src/
│   ├── cli.js                           # Điểm vào CLI chính
│   ├── lib/                             # Các module xử lý (prepare, ffmpeg, transcribe, validate, sync, search, utils)
│   └── scripts/whisper_transcribe.py    # Script Python gọi faster-whisper
├── .tmp/analyze/                        # Thư mục chứa chunk proxy tạm (tự dọn khi `finalize` hoặc `clean`)
├── plans/                               # Thư mục kịch bản dựng (giai đoạn Video Editing)
└── outputs/                             # Thư mục thành phẩm dựng (giai đoạn Video Editing)
```

---

## Quy trình sử dụng chuẩn

Bạn có thể chạy trực tiếp qua `node src/cli.js ...` hoặc `npm run vid -- ...`.

### Bước 1: Kiểm tra danh sách video (`status`)
```bash
node src/cli.js status
```
Liệt kê toàn bộ file trong `videos/` cùng `video_id` gợi ý, dung lượng và trạng thái (`pending`, `extracted`, `completed`).

### Bước 2: Chuẩn bị & trích tín hiệu kỹ thuật (`prepare`)
```bash
node src/cli.js prepare "videos/<ten-file>"
```
* Nếu muốn chạy kèm nhận dạng giọng nói bằng Whisper ngay sau khi prepare:
  ```bash
  node src/cli.js prepare "videos/<ten-file>" --transcribe --model small --language vi
  ```

### Bước 3: Quan sát nội dung & điền metadata
Xem video (hoặc các chunk trong `.tmp/analyze/<video_id>/`), tham chiếu các mốc trong `processing.json` (và `transcript.json` nếu có), sau đó hoàn thiện:
- `metadata/<video_id>/summary.md` (điền đầy đủ YAML frontmatter, xóa hết `TODO`, thêm `Topic Map` và `Key Moments`)
- `metadata/<video_id>/clips.md` (tách rõ phần quan sát `observed` và gợi ý dựng `editorial`)

> Chi tiết định dạng xem tại [knowledges/video-analysis-schema.md](knowledges/video-analysis-schema.md).

### Bước 4: Kiểm tra, đồng bộ chỉ mục & dọn dẹp (`finalize`)
```bash
node src/cli.js finalize <video_id>
```
Lệnh này sẽ lần lượt:
1. Chạy `validate` để kiểm tra YAML, `TODO` còn sót, timecode hợp lệ, trùng lặp ở vùng overlap và các trường bắt buộc.
2. Cập nhật `status: "completed"` trong `processing.json`.
3. Chạy `sync` để cập nhật `metadata/INDEX.md` và `metadata/TOPICS.md`.
4. Xóa thư mục proxy tạm `.tmp/analyze/<video_id>/`.

---

## Danh sách lệnh CLI

| Lệnh | Mô tả & Tùy chọn chính |
|---|---|
| `status` | Quét `videos/` và hiển thị trạng thái phân tích của từng file (JSON). |
| `prepare <video_path>` | Trích xuất thông số kỹ thuật, tín hiệu chuyển cảnh/im lặng, chia chunk và tạo khung `summary.md` / `clips.md`.<br>Tùy chọn: `--id <video_id>`, `--force` (bỏ qua cảnh báo trùng `sha256`), `--overwrite-scaffold`, `--transcribe`, `--model <size>`, `--language <lang>`, `--srt <file>`. |
| `transcribe <video_id>` | Tách `transcript.json` (word timestamps) và `transcript.srt` cho video đã chạy `prepare`.<br>Tùy chọn: `--model <tiny\|base\|small\|medium>` (mặc định: `small`), `--language <lang>` (mặc định: `vi`), `--srt <file>` (nhập từ file `.srt` có sẵn). |
| `validate <video_id>` | Kiểm tra tính hợp lệ của `summary.md` và `clips*.md`. Trả exit code `1` nếu có lỗi. |
| `finalize <video_id>` | Chạy `validate` → đánh dấu `completed` → `sync` → dọn `.tmp/analyze/<video_id>/`. |
| `sync` | Tái tạo toàn bộ `metadata/INDEX.md` và `metadata/TOPICS.md` từ dữ liệu nguồn trong `metadata/*/`. |
| `search [filters]` | Tìm kiếm clip trên toàn bộ `metadata/`.<br>Bộ lọc: `--category`, `--tag`, `--query`, `--topic`, `--role`, `--type`, `--usable <yes\|partial\|no>`, `--standalone <yes\|no>`, `--priority <high\|normal\|low>`, `--video <video_id>`, `--json`. |
| `clean [video_id]` | Xóa file proxy/chunk tạm trong `.tmp/analyze/` (xóa riêng theo `<video_id>` hoặc toàn bộ). |

### Ví dụ tìm kiếm clip
```bash
# Tìm các clip hook có thể đứng độc lập thuộc chủ đề color_grading
node src/cli.js search --topic color_grading --role hook --usable yes --standalone yes

# Tìm theo từ khóa xuất hiện trong lời thoại/mô tả và xuất JSON
node src/cli.js search --query "premiere" --json
```

---

## Tài liệu liên quan

- Quy chuẩn schema dữ liệu: [knowledges/video-analysis-schema.md](knowledges/video-analysis-schema.md)
- Skill quy trình phân tích cho Agent: [.agents/skills/analyze-video/SKILL.md](.agents/skills/analyze-video/SKILL.md)
