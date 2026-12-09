# Feature index

Profile application is implemented under `src/runtime-security/profile-application/`. No capability
map is recorded: the single feature-module root and its entrypoint are already clear, and no ADR
constrains extending it yet.

Add a capability map only when it materially helps engineers extend an implemented capability. Keep
package/entrypoint links synchronized with the implementation; do not create placeholder feature
maps.
