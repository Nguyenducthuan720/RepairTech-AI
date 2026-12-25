"""Download Kaggle PC Parts dataset (CC0) into git-ignored ai-service/datasets/raw/."""

import os
from pathlib import Path

RAW_DIR = Path(__file__).resolve().parent / "raw"
RAW_DIR.mkdir(parents=True, exist_ok=True)
os.environ["KAGGLEHUB_CACHE"] = str(RAW_DIR)

import kagglehub  # noqa: E402


def main() -> None:
    path = kagglehub.dataset_download("rohitmit98/pc-parts-by-type")
    print("Path to PC parts dataset:", path)


if __name__ == "__main__":
    main()
