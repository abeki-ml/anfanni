"""Deletes the throwaway accounts the browser tests created in Supabase (emails anfanni.e2e.*@example.com).

Run from the backend/ folder with its environment on:   python ../frontend/e2e/delete_test_users.py
It reads the Supabase address and service key from backend/.env on its own and never prints them.
Only accounts whose email starts with "anfanni.e2e." and ends with "@example.com" are touched.
"""

import json
import sys
import urllib.parse
import urllib.request

from app.config import settings


def main() -> int:
    if not settings.supabase_url or not settings.supabase_service_role_key:
        print("Supabase is not set up in backend/.env: nothing to delete.")
        return 1
    headers = {"apikey": settings.supabase_service_role_key, "Authorization": f"Bearer {settings.supabase_service_role_key}"}
    base = f"{settings.supabase_url}/auth/v1/admin/users"

    def call(method: str, url: str):
        request = urllib.request.Request(url, method=method, headers=headers)
        with urllib.request.urlopen(request, timeout=30) as response:
            body = response.read()
            return json.loads(body) if body else {}

    deleted = 0
    page = 1
    while True:
        users = call("GET", base + "?" + urllib.parse.urlencode({"page": page, "per_page": 200})).get("users", [])
        for user in users:
            email = (user.get("email") or "").lower()
            if email.startswith("anfanni.e2e.") and email.endswith("@example.com"):
                call("DELETE", f"{base}/{user['id']}")
                deleted += 1
        if len(users) < 200:
            break
        page += 1
    print(f"Deleted {deleted} test account(s).")
    return 0


if __name__ == "__main__":
    sys.exit(main())
