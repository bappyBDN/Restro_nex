"""Public QR origin resolution, without a running database."""
import unittest

from app.core.config import Settings


class PublicUrlTests(unittest.TestCase):
    def settings(self, public="http://localhost:5173", render=""):
        return Settings(_env_file=None, DATABASE_URL="postgresql://unused",
                        PUBLIC_APP_URL=public, RENDER_EXTERNAL_URL=render)

    def test_render_replaces_local_and_empty_origins(self):
        for local in ("", "http://localhost:5173", "http://127.0.0.1:8000", "http://[::1]:8000"):
            with self.subTest(local=local):
                cfg = self.settings(local, "https://restro-nex.onrender.com/")
                self.assertEqual(cfg.PUBLIC_APP_URL, "https://restro-nex.onrender.com")

    def test_custom_domain_takes_precedence(self):
        cfg = self.settings(" https://menu.example.com/ ", "https://restro-nex.onrender.com")
        self.assertEqual(cfg.PUBLIC_APP_URL, "https://menu.example.com")

    def test_local_development(self):
        self.assertEqual(self.settings().PUBLIC_APP_URL, "http://localhost:5173")

    def test_invalid_origin_is_rejected(self):
        for url in ("/menu", "javascript:alert(1)", "https://"):
            with self.subTest(url=url), self.assertRaises(ValueError):
                self.settings(url)


if __name__ == "__main__":
    unittest.main()
