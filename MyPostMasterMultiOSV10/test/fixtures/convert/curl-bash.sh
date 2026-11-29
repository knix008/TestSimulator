curl 'https://api.example.com/v1/items?sort=desc' \
  -X PATCH \
  -H 'Content-Type: application/json' \
  -H "Authorization: Bearer abc.def" \
  -H $'X-Note: it\'s \u00e9' \
  -b 'sid=123; theme=dark' \
  --compressed -k -L \
  --data-raw '{"name":"O'\''Brien","path":"C:\\tmp","cost":"$5"}'
