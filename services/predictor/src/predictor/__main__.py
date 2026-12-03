"""`python -m predictor ...`: the same as the `predictor` command (how the backend's runner starts it)."""
import sys

from .cli import main

sys.exit(main())
