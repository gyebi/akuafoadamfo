# Akan Audio Setup For AkuafoAdamfo (No API, No Model Download)

AkuafoAdamfo supports Akan/Twi playback using native recorded clips.

## Add these files

Put these exact files in `assets/akan-audio/`:

- `plant-now.mp3`
- `wait-few-days.mp3`
- `do-not-plant-yet.mp3`

## How it works

- When the user taps **Translate & Speak (Akan)**, the app plays the clip that matches the recommendation status.
- If a clip is missing, the app falls back to browser speech synthesis.

## Recording guidance

- Use a native Asante Twi speaker.
- Keep each clip short and direct.
- Record in a quiet room with consistent volume.
- Export MP3 at 44.1kHz or 48kHz.
