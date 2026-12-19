"""Voice-over with ElevenLabs (Rachelle, eleven_v3), same voice as the sundial-film pipeline.
DO NOT RUN until the live demo works with the real Token Factory key (numbers in the script must be final).
Reads ELEVENLABS_API_KEY from film/.env (gitignored); writes vo/<id>.wav (48 kHz, silence trimmed)
and vo/durations.{json,js}, which film.html picks up instead of script-durations.js."""
import json
import os
import subprocess
import urllib.request

KEY = dict(l.strip().split("=", 1) for l in open(".env") if "=" in l)["ELEVENLABS_API_KEY"]
VOICE = "G3Il95iGz0lclzMySk7L"  # Rachelle - TV & Radio Commercials
TAG = {"hook": "curious", "miss": "matter-of-fact", "brand": "excited", "prove": "confident", "reject": "confident", "close": "excited"}

s = json.load(open("script.json"))
os.makedirs("vo/lines", exist_ok=True)
out = []
for sc in s["scenes"]:
    text = f"[{TAG.get(sc['id'], 'warm')}] " + sc["line"]
    mp3 = f"vo/lines/{sc['id']}.mp3"
    if not os.path.exists(mp3):
        body = json.dumps({"text": text, "model_id": "eleven_v3", "voice_settings": {"stability": 0.5, "similarity_boost": 0.8}}).encode()
        req = urllib.request.Request(f"https://api.elevenlabs.io/v1/text-to-speech/{VOICE}?output_format=mp3_44100_192", data=body,
                                     headers={"xi-api-key": KEY, "Content-Type": "application/json"})
        open(mp3, "wb").write(urllib.request.urlopen(req, timeout=120).read())
    wav = f"vo/{sc['id']}.wav"
    subprocess.run(["ffmpeg", "-y", "-loglevel", "error", "-i", mp3, "-af",
                    "silenceremove=start_periods=1:start_threshold=-45dB:start_silence=0.05,areverse,"
                    "silenceremove=start_periods=1:start_threshold=-45dB:start_silence=0.12,areverse",
                    "-ar", "48000", "-ac", "1", wav], check=True)
    dur = float(subprocess.run(["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", wav],
                               capture_output=True, text=True).stdout)
    out.append({"id": sc["id"], "seconds": round(dur, 2)})
    print(sc["id"], out[-1]["seconds"], flush=True)
json.dump(out, open("vo/durations.json", "w"), indent=1)
open("vo/durations.js", "w").write("window.DUR=" + json.dumps({x["id"]: x["seconds"] for x in out}) + ";\n")
print("total", round(sum(x["seconds"] for x in out), 2))
