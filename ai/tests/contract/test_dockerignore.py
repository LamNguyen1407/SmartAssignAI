from pathlib import Path

DOCKERIGNORE = Path(__file__).parents[2] / ".dockerignore"


def test_env_files_of_every_folder_stay_out_of_the_image() -> None:
    """Mẫu không có `**/` chỉ khớp ở gốc build context, không chặn `runner/.env`."""
    lines = DOCKERIGNORE.read_text("utf-8").splitlines()
    assert "**/.env" in lines
    assert lines.index("!**/.env.example") > lines.index("**/.env.*")
