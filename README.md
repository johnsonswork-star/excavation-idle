# excavation-idle

Excavation-themed idle/incremental game.

Phone-first vanilla HTML, CSS, and JS. No build step. Serve the repo root over HTTP and open `index.html`.

```bash
python3 -m http.server 8080
```

Then visit `http://localhost:8080/`.

Gameplay numbers live in `src/tune.js`. Other modules read from `TUNE`.
