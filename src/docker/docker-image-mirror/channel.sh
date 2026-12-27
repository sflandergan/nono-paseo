# Sends the mirror's image requests on stdout and hands the answers from stdin back, until it ends.
cd "$RUN_DIRECTORY" || exit 1
rm -f "requests.$$"
mkfifo "requests.$$" || exit 1
cat <>"requests.$$" &
requests_reader=$!
printf 'open\n'
printf '%s\n' "$$" > "channel.$$" && mv "channel.$$" channel
while read -r request answer; do
  case $request in '' | *[!0-9]*) continue ;; esac
  [ -p "answers.$request" ] && printf '%s\n' "$answer" 1<>"answers.$request"
done
[ "$(cat channel)" = "$$" ] && rm -f channel
rm -f "requests.$$"
kill "$requests_reader"
