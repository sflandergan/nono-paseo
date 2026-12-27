# Answers one HTTP request; nc runs it with the connection as stdin and stdout.
cd "${MIRROR_DIRECTORY}" || exit 1
run=${RUN_DIRECTORY}
reply_empty() {
  printf 'HTTP/1.1 %s\r\nContent-Length: 0\r\nConnection: close\r\n\r\n' "$1"
  exit 0
}
reply_file() {
  printf 'HTTP/1.1 200 OK\r\nContent-Type: %s\r\nContent-Length: %s\r\nDocker-Content-Digest: sha256:%s\r\nConnection: close\r\n\r\n' "$2" "$(stat -c %s "$1")" "$3"
  [ "$method" = HEAD ] || cat "$1"
  exit 0
}
# The media type of the manifest or index in file $1; its first mention may be a child entry.
manifest_type() {
  if grep -q '"manifests"' "$1"; then
    pattern='application/vnd\.(oci\.image\.index|docker\.distribution\.manifest\.list)\.v[0-9]+\+json'
    default=application/vnd.oci.image.index.v1+json
  else
    pattern='application/vnd\.(oci\.image|docker\.distribution)\.manifest\.v[0-9]+\+json'
    default=application/vnd.oci.image.manifest.v1+json
  fi
  type=$(grep -oE "$pattern" "$1" | head -n 1)
  printf '%s' "${type:-$default}"
}
# Sets blob to the file of the SHA-256 digest $1 in any copy.
find_blob() {
  case $1 in *[!0-9a-f]*) return 1 ;; esac
  [ "${#1}" -eq 64 ] || return 1
  for blob in images/*/blobs/sha256/"$1"; do
    [ -f "$blob" ] && return 0
  done
  return 1
}
# Asks the plugin for the image named $1 and sets image to the copy it made ready.
request_image() {
  [ "${#1}" -le 512 ] || return 1
  channel=$(cat "$run/channel" 2>/dev/null) || return 1
  [ -p "$run/requests.$channel" ] || return 1
  answer_pipe=$run/answers.$$
  rm -f "$answer_pipe"
  mkfifo "$answer_pipe" || return 1
  trap 'rm -f "$answer_pipe"' EXIT
  exec 3<>"$answer_pipe"
  printf '%s %s\n' "$$" "$1" 1<>"$run/requests.$channel"
  waited=0
  until read -r -t 1 answer <&3; do
    waited=$((waited + 1))
    [ "$waited" -lt 630 ] && [ -d "/proc/$channel" ] || return 1
  done
  case $answer in 'ready '*) image=${answer#ready } ;; *) return 1 ;; esac
}
read -r -t 10 method target _ || exit 0
while read -r -t 10 header; do
  [ "$header" = "$(printf '\r')" ] && break
done
case $method in GET | HEAD) ;; *) reply_empty '405 Method Not Allowed' ;; esac
path=${target%%\?*}
query=${target#"$path"}
case $path in
  /v2/) reply_empty '200 OK' ;;
  /v2/*/manifests/*) kind=manifests ;;
  /v2/*/blobs/*) kind=blobs ;;
  *) reply_empty '404 Not Found' ;;
esac
reference=${path##*/}
repository=${path#/v2/}
repository=${repository%/"$kind"/*}
case $reference in
  sha256:*)
    digest=${reference#sha256:}
    find_blob "$digest" || reply_empty '404 Not Found'
    ;;
  *)
    [ "$kind" = manifests ] || reply_empty '404 Not Found'
    host=$(printf '%s' "$query" | sed -n 's/^.*[?&]ns=\([^&]*\).*$/\1/p' | sed 's/%3[Aa]/:/g')
    request_image "${host:-docker.io}/$repository:$reference" || reply_empty '404 Not Found'
    digest=$(grep -oE '"digest" *: *"sha256:[0-9a-f]{64}"' "images/$image/index.json" | head -n 1 | grep -oE '[0-9a-f]{64}')
    find_blob "$digest" || reply_empty '404 Not Found'
    ;;
esac
if [ "$kind" = manifests ]; then
  reply_file "$blob" "$(manifest_type "$blob")" "$digest"
fi
reply_file "$blob" application/octet-stream "$digest"
