OptiScaler 10.0.0-dev (8802b2b4-azur18) (20261211_113028)
License: GPL-3.0 (see LICENSE in the OptiScaler repository).
Upstream: https://github.com/optiscaler/OptiScaler commit 8802b2b470db0462fa1ed03a125e793a7c06d735
azur18-source.patch is the complete diff from that commit (OptiScaler/ folder) to the shipped build:
Chinese localization, Modulus XeFG compatibility / 2x-6x / HUD / present-stats patches, the Azur panel, the
Azur Promilia DX11 final-pass HUD-less capture (HUDFixFinalPass) with the hudless format-family check, the
DX11-over-DX12 swapchain fix for window focus changes (same-size resizes skipped, queues idled before a resize),
render-size settling for DLSS-NR and XeFG, 3DMigoto [Present] Mod-panel capture with hidden-window tracking and
ReShade hidden-swapchain bypass (azur16-16d), Detours concurrency lock and startup race fixes (azur17), and a
dedicated D3D12 bridge device plus unwrapped DX11 device/context lookup for XXMI 1.4.x readiness (azur18).
Apply with: git apply -p2 azur18-source.patch (inside a checkout of the upstream commit).
