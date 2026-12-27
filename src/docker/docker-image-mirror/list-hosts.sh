# Adds the hosts in the arguments to the host list; BuildKit reads them after a restart.
cd "${MIRROR_DIRECTORY}" || exit 1
result=configured
for host in "$@"; do
  grep -qxF "$host" hosts || printf '%s\n' "$host" >> hosts || exit 1
  grep -qxF "[registry.\"$host\"]" buildkitd.toml || result=restart
done
echo "$result"
