from python_version import require_python

require_python()

# Before other modules read os.environ.
from dataforge.platform.env_file import load_env_file

load_env_file()

from dataforge.app.factory import create_app

app = create_app()
