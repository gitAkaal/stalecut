from . import handlers
from .models import Note
from .util import slugify


def run(kind, title):
    note = Note(slugify(title))
    getattr(handlers, "on_" + kind)(note)
    return note


if __name__ == "__main__":
    run("create", "Hello World")
