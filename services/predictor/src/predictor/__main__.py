"""`python -m predictor ...`: the same as the `predictor` command (how the backend's runner starts it)."""
import sys

from .cli import main

if __name__ == "__main__":        # a worker process imports this file too
    sys.exit(main())
