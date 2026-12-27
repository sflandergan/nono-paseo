# Stores the image archive sent on stdin as the copy $1, unless the copy exists.
cd "${MIRROR_DIRECTORY}" || exit 1
if [ -d "images/$1" ]; then
  echo stored
  exit 0
fi
copy=copies/$1.$$
trap 'rm -rf "$copy"' EXIT
mkdir "$copy" || exit 1
echo send
tar -x -o -f - -C "$copy" || exit 1
# The archive has oci-layout after every blob, so an archive that was cut off lacks it.
if [ ! -f "$copy/oci-layout" ] || [ ! -f "$copy/index.json" ]; then
  echo 'the image archive has no complete OCI layout' >&2
  exit 1
fi
# Another command may have stored the same image meanwhile; -T refuses to move into its copy.
mv -T "$copy" "images/$1" 2> /dev/null || [ -d "images/$1" ] || exit 1
echo stored
