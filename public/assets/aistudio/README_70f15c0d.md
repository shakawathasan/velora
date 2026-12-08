# VELORA

Needs Python 3.10+ and FFmpeg on your PATH (used to merge video and audio without re-encoding).

    pip install fastapi uvicorn httpx yt-dlp
    uvicorn server:app --port 8000

Open http://localhost:8000. To try it from a phone on the same trusted Wi-Fi, add `--host 0.0.0.0` and open your computer's IP address.

Update often with `pip install -U yt-dlp`, because platforms change their pages.

Before making this public, add user rate limits, a file size cap and a job limit.
