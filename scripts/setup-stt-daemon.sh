#!/usr/bin/env bash
set -euo pipefail

VENV="${HOME}/.openclaw/venv/whisper-live"
SERVICE_DIR="${HOME}/.config/systemd/user"
SERVICE_FILE="${SERVICE_DIR}/whisper-daemon.service"
DAEMON_SCRIPT="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/stt_daemon.py"
PYTHON_BIN="${VENV}/bin/python"

if [ ! -f "${PYTHON_BIN}" ]; then
  echo "Error: Python virtual environment not found at ${VENV}."
  echo "Please ensure whisper is installed."
  exit 1
fi

echo "Ensuring static-ffmpeg is installed in venv..."
"${VENV}/bin/pip" install -q static-ffmpeg || true

# medium.en is the default: it copes with noisy RF audio far better than base/small.
# Override with STT_MODEL=base.en on CPU-only hosts where latency matters more.
MODEL="${STT_MODEL:-medium.en}"
if "${PYTHON_BIN}" -c "import torch; exit(0 if torch.cuda.is_available() else 1)" 2>/dev/null; then
  echo "CUDA GPU detected: using '${MODEL}' model with GPU acceleration."
else
  echo "CPU inference detected: using '${MODEL}' model."
  echo "  medium.en is slow on CPU (several seconds per transmission); rerun with STT_MODEL=base.en for ~1.0s latency."
  if command -v nvidia-smi >/dev/null 2>&1; then
    # Usually a PyTorch wheel built for a newer CUDA than the driver supports;
    # torch then silently falls back to CPU (~5x slower STT).
    echo "WARNING: an NVIDIA GPU is present but torch cannot use CUDA."
    echo "  Driver: $(nvidia-smi --query-gpu=driver_version --format=csv,noheader | head -1)"
    echo "  Check:  ${PYTHON_BIN} -c 'import torch; torch.cuda.is_available()'"
    echo "  Fix:    reinstall torch for a CUDA version your driver supports, e.g."
    echo "          ${VENV}/bin/pip install torch==2.5.1 --index-url https://download.pytorch.org/whl/cu121"
  fi
fi

mkdir -p "${SERVICE_DIR}"

cat << EOF > "${SERVICE_FILE}"
[Unit]
Description=Hot-Loaded Whisper STT Daemon
After=network.target

[Service]
Type=simple
Environment="PATH=${HOME}/.local/bin:${VENV}/bin:/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin"
ExecStart=${PYTHON_BIN} ${DAEMON_SCRIPT} --model ${MODEL} --port 18088
Restart=always
RestartSec=5

[Install]
WantedBy=default.target
EOF

systemctl --user daemon-reload
systemctl --user enable --now whisper-daemon.service

if command -v loginctl >/dev/null 2>&1; then
  loginctl show-user "${USER}" -p Linger --value >/dev/null 2>&1 || true
fi

echo ""
echo "✅ Whisper hot-loaded daemon installed and started!"
echo "Model (${MODEL}) is loaded in memory, ready to transcribe instantly."
echo "Verify status: systemctl --user status whisper-daemon.service"
echo "Check logs: journalctl --user -u whisper-daemon.service -f"
