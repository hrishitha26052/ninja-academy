# Ninja Academy

A character-inspired study tutor prototype for grades 6–10. Pick a guide from Naruto, Jujutsu Kaisen, or One Piece, choose a subject and chapter, and ask follow-up questions by typing or using speech recognition.

## Run locally

Requires Node.js 20 or later. The project uses Node’s built-in HTTP server and fetch, so there are no npm packages to install.

1. Copy `.env.example` to `.env`.
2. Add your OpenAI API key to `OPENAI_API_KEY` in `.env`. Keep this file private and never paste the key into the webpage or source code.
3. From this folder, run `npm start`.
4. Open `http://localhost:8000`.

The AI key is read only by the local Node server. Without a key, the page and character picker still load, but AI chapter teaching and doubt replies are unavailable. The API model can be changed with `OPENAI_MODEL` in `.env`.

## Run with infrastructure as code

`compose.yaml` describes the web app container, port, runtime settings, and AI model. With Docker installed, copy `.env.example` to `.env`, add the API key if you want live AI, then run:

```sh
docker compose up --build
```

Open `http://localhost:8000`. Stop the container with `Ctrl+C`; run `docker compose down` to remove it.

Character portraits load on demand from the Jikan API, which provides MyAnimeList character image links. Results are cached in your browser and by the local server; some names may not have a matching result and will keep their illustrated placeholder. Jikan is an unofficial API and image rights belong to their respective owners. The browser speech feature uses the device’s generic speech synthesis and recognition voices. It does not reproduce anime voice actors. The character personas are fan-made teaching interpretations, not official portrayals. Every listed character has a profile view.
