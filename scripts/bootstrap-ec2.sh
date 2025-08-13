#!/bin/bash
set -e

USER_ID=$1
PORT=$2

if [ -z "$USER_ID" ] || [ -z "$PORT" ]; then
  echo "Usage: $0 <USER_ID> <PORT>"
  exit 1
fi

VENV_DIR="/home/ubuntu/venvs/${USER_ID}"
LOG_FILE="/home/ubuntu/jupyter_${USER_ID}.log"

echo "=== Bootstrapping environment for user ${USER_ID} on port ${PORT} ==="

# Update system packages if needed
if [ ! -f "/tmp/system_updated" ]; then
  echo "Updating system packages..."
  sudo apt-get update -y
  sudo apt-get install -y python3-pip python3-venv python3-dev build-essential
  touch "/tmp/system_updated"
fi

# Create venv if it doesn't exist
if [ ! -d "$VENV_DIR" ]; then
  echo "Creating new virtual environment for ${USER_ID}..."
  mkdir -p "$(dirname "$VENV_DIR")"
  python3 -m venv "$VENV_DIR"
  source "$VENV_DIR/bin/activate"
  pip install --upgrade pip
  pip install jupyterlab ipykernel notebook
  # Install additional common packages
  pip install numpy pandas matplotlib seaborn plotly scipy scikit-learn
else
  echo "Reusing existing virtual environment for ${USER_ID}..."
  source "$VENV_DIR/bin/activate"
fi

# Create notebooks directory
mkdir -p "/home/ubuntu/notebooks"
cd "/home/ubuntu/notebooks"

# Kill any existing Jupyter process for this port
if lsof -i:$PORT -t >/dev/null 2>&1; then
  echo "Killing existing process on port ${PORT}..."
  kill -9 $(lsof -i:$PORT -t) 2>/dev/null || true
  sleep 2
fi

# Clean up old log file
rm -f "$LOG_FILE"

# Start JupyterLab for this user
echo "Starting JupyterLab on port ${PORT}..."
source "$VENV_DIR/bin/activate"

# Generate Jupyter config if it doesn't exist
if [ ! -f "/home/ubuntu/.jupyter/jupyter_lab_config.py" ]; then
  jupyter lab --generate-config
fi

# Start Jupyter with proper configuration
nohup jupyter lab \
  --ip=0.0.0.0 \
  --port=${PORT} \
  --no-browser \
  --allow-root \
  --NotebookApp.token='' \
  --NotebookApp.password='' \
  --NotebookApp.allow_origin='*' \
  --NotebookApp.disable_check_xsrf=True \
  --notebook-dir=/home/ubuntu/notebooks \
  > "$LOG_FILE" 2>&1 &

JUPYTER_PID=$!
echo "Jupyter started with PID: $JUPYTER_PID"

# Wait a few seconds and verify it's still running
sleep 5
if ! kill -0 $JUPYTER_PID 2>/dev/null; then
  echo "ERROR: Jupyter process died immediately!"
  cat "$LOG_FILE"
  exit 1
fi

echo "Jupyter successfully started on port ${PORT}"
echo "Log file: $LOG_FILE"