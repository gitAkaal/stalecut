class Note:
    def __init__(self, slug):
        self.slug = slug

    def __repr__(self):
        return f"Note({self.slug})"


class OldNote:
    pass
