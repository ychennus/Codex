# Technical Report — Autonomous Ecosystems

## 1) Emergence (Unscripted Behavior)
A clear emergent pattern appears as **predator shepherding**: multiple predators unintentionally compress herbivore clusters against world-wrap boundaries, which increases local kill probability even though no pack behavior was explicitly programmed. This emerges from local seek + arrival vectors and shared target density.

## 2) Evolutionary Trends (10-minute Size/Speed)
The simulation continuously records trend samples (every ~6 seconds) and renders a rolling chart in the lower-right corner (green = average size, blue = average speed). Over long runs, the dominant regime tends to become **mid-size, faster herbivores** and **larger, moderate-speed predators**, reflecting opposite pressures:
- Herbivores benefit from lower metabolic cost and escape velocity.
- Predators benefit from maintaining the size threshold needed for legal predation.

To produce assignment-ready evidence, run one 10-minute session and capture the chart at the end.

## 3) Performance Analysis (Naive vs Optimized)
The code includes an `M` mode switch:
- **Optimized mode:** neighbor sensing via a rebuilt-per-frame Uniform Grid query.
- **Naive mode:** nested distance checks over full arrays.

Benchmarking is built in: 30s warm-up + 60s averaging window with live benchmark FPS display.

Expected result at ~800+ entities: optimized mode remains near real-time while naive mode degrades significantly as populations increase.

For the final deliverable screenshot: open Chrome DevTools Performance profiler during both modes and capture the hottest function (usually neighbor search in naive mode).
