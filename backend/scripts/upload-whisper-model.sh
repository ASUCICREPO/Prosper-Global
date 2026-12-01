#!/usr/bin/env bash
# Put the Whisper model in the data bucket, for AcornWhisperStack (its container has no internet
# access). Run once before the first deployment. Needs AWS credentials and Python (~3 GB download).
set -euo pipefail

MODEL="Systran/faster-whisper-large-v3"
REVISION="${WHISPER_REVISION:-edaa852ec7e145841d8ffdb056a99866b5f0a478}"
PREFIX="models/whisper-large-v3"

BUCKET=$(aws cloudformation list-exports --query "Exports[?Name=='AcornCoreStack-DataBucketName'].Value" --output text | tr -d '\r')
WORK=$(mktemp -d)

python -m venv "$WORK/venv"
PY="$WORK/venv/bin/python"; [ -x "$PY" ] || PY="$WORK/venv/Scripts/python"
"$PY" -m pip install -q huggingface_hub==0.26.2
"$PY" - "$WORK/model" "$MODEL" "$REVISION" <<'PYTHON'
import sys
from huggingface_hub import snapshot_download
snapshot_download(sys.argv[2], revision=sys.argv[3], local_dir=sys.argv[1], allow_patterns=['*.json', '*.bin', '*.txt'])
PYTHON
aws s3 cp "$WORK/model" "s3://$BUCKET/$PREFIX/" --recursive --exclude '.cache/*' --no-progress
echo "Done: s3://$BUCKET/$PREFIX/ (temporary files: $WORK)"
