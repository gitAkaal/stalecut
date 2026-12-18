LEGACY_LIMIT = 100


def slugify(text):
    return text.lower().replace(" ", "-")


def unused_helper(text):
    return text.strip()


def _private_unused(text):
    return text.upper()
