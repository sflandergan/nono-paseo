cd "$MIRROR_DIRECTORY"
rm -rf copies
mkdir copies
touch hosts
{
  printf '[registry."%s"]\n  http = true\n' "$MIRROR_HOST:$MIRROR_PORT"
  { echo docker.io; cat hosts; } | sort -u | while read -r host; do
    [ "$host" = "$MIRROR_HOST:$MIRROR_PORT" ] && continue
    printf '[registry."%s"]\n  mirrors = ["%s"]\n' "$host" "$MIRROR_HOST:$MIRROR_PORT"
  done
} > buildkitd.toml
while :; do
  nc -lk -s "$MIRROR_HOST" -p "$MIRROR_PORT" -e sh "$MIRROR_DIRECTORY/serve.sh" || true
  sleep 1
done > /dev/null 2>&1 &
touch "$RUN_DIRECTORY/ready"
cd /
exec rootlesskit buildkitd --oci-worker-no-process-sandbox --config "$MIRROR_DIRECTORY/buildkitd.toml"
