# Removes every copy that is not named by an argument.
cd "${MIRROR_DIRECTORY}/images" || exit 1
for image in *; do
  [ -d "$image" ] || continue
  case " $* " in
    *" $image "*) ;;
    *) rm -rf "$image" || exit 1 ;;
  esac
done
echo removed
