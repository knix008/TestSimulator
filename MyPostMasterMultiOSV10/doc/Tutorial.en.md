# MyPostMaster Tutorial

This tutorial walks through the basic way of working with an API in MyPostMaster, from start to end: send a request, add params, headers and a body, save it to a collection, use an environment and variables, write a test script, run the collection with the Runner, start a mock server, generate a code snippet, connect to a WebSocket and export. It takes about 30 minutes.

Menu, button and tab names are exactly what the program shows. Every feature is described in detail in the [User's Guide](UsersGuide.en.md). The tour that moves the real window inside the program is Help › Tutorial (Shift+F1).

## 0. Preparation: the local test server

So that you can follow along without the internet, the repository has a test server. Open a terminal in the project folder and run it.

```bash
npm run setup                 # once
node test/servers/run.mjs     # the test server (= npm run test:servers)
```

The server picks free ports and prints their addresses as one JSON line.

```json
{"http":"http://127.0.0.1:55414","ws":"ws://127.0.0.1:55414/ws","graphql":"http://127.0.0.1:55414/graphql","socketio":"http://127.0.0.1:55420", ...}
```

Wherever this tutorial says `http://127.0.0.1:PORT`, use the `"http"` address; for the WebSocket use the `"ws"` address. Ctrl+C stops the server. Instead of the test server you can use the public server of the sample collections (HTTP echo: `https://httpbin.org`), which has the same paths `/get`, `/post`, `/headers`.

Start the app in another terminal.

```bash
npm start       # the desktop app
npm run dev     # or the web build (open it in a browser)
```

![The start page](images/en/tutorial-start.webp)

The start page opens. The Get started card has New request, New collection, New environment and Import; the Sample collections card has the sample collections (HTTP echo, JSONPlaceholder, GraphQL, real-time protocols).

## 1. Your first request

1. Press **New request** (Ctrl+T) on the Get started card or the toolbar.
2. Check that the method is GET and type `http://127.0.0.1:PORT/get?hello=world` into the URL.
3. Press **Send** (Ctrl+Enter).

![The first request and its response](images/en/tutorial-first-request.webp)

The response below shows the status **200 OK**, the time and the size, with the body laid out. The server echoes the request, so `args` holds `hello: world`. Try the Raw and Preview modes of the body and the Headers, Cookies and Timeline parts. The Timeline has the time of every phase from the DNS lookup to the download and the request as sent.

## 2. Params

1. Open the **Params** part under the URL.
2. The Query params table already has `hello = world`. Type the key `page` and the value `2` into the empty row: the URL becomes `...?hello=world&page=2`.
3. Edit the URL instead and the table follows. Untick a row to leave that param out.
4. Press Send again.

![The Query params table](images/en/tutorial-params.webp)

Segments starting with a colon, like `/:id`, get a Path variables table. Bulk edit changes everything at once as `key:value` lines.

## 3. Headers

1. Change the URL to `http://127.0.0.1:PORT/headers`.
2. In the **Headers** part type the key `X-Tutorial` and the value `MyPostMaster`. Typing a key suggests common header names.
3. Send: the server returns the headers it received, `x-tutorial` among them.

![The Headers part](images/en/tutorial-headers.webp)

Show auto-generated headers lists the headers the app adds (User-Agent, Accept, X-Request-Token …); untick one to leave it out.

## 4. Sending a JSON body

1. Change the method to **POST** and the URL to `http://127.0.0.1:PORT/post`.
2. In the **Body** part choose **raw** and keep the format at **JSON** on the right.
3. Write the body below. Beautify fixes the indentation.

```json
{
  "name": "MyPostMaster",
  "id": 1
}
```

4. Send: the `json` field of the response returns the body you sent.

![A raw JSON body](images/en/tutorial-body.webp)

Raw JSON adds `Content-Type: application/json` on its own. form-data sends files, x-www-form-urlencoded sends a form and binary sends a file byte for byte.

## 5. Saving to a collection

To use a request again, save it in a collection.

1. Make a collection with **New collection** (Ctrl+Shift+N) on the toolbar and name it `Local test server`.
2. In the tab of the GET `http://127.0.0.1:PORT/get?hello=world` request, press **Save** (Ctrl+S).
3. Choose the Request name (e.g. `Hello`) and Save to (the collection you just made) and confirm. Choosing + New collection under Save to makes one on the spot.

![The Save request window](images/en/tutorial-save.webp)

4. The request appears in the collection in the sidebar on the left. A click on the collection name opens the collection tab.

![The collection tab and the sidebar](images/en/tutorial-collection.webp)

The Overview of a collection holds a Markdown description; its Authorization, Scripts and Variables parts apply to every request inside. Right-click in the sidebar for Add folder, Rename, Duplicate and Delete, and drag and drop to reorder. The picture shows the collection with a few more requests and a folder (Response formats). An edited saved request shows Edited on its tab; Ctrl+S saves it again.

## 6. Environments and variables

Replace the server address by a variable so you do not type it into every request.

1. Choose ▾ of New request on the toolbar › **New environment** (or New environment on the Get started card) and name it `Local`.
2. In the environment tab, give the variable `base` the Initial value (shared) `http://127.0.0.1:PORT`. Add a variable `token` and set its type to **secret**: its value is masked.
3. Choose `Local` in the Active environment picker at the right of the tab strip.

![An environment tab: initial and current values](images/en/tutorial-environment.webp)

The Initial value (shared) is exported; the Current value (local) is used on this computer only. Scripts change current values.

4. Change the URL of the saved request to `{{base}}/get?page={{page}}&size=10`. Typing `{{` lists the variables; defined variables are green and unknown ones red.
5. Keep `page` as a collection variable: collection tab › Variables, `page = 1`. Variables resolve local → data → environment → collection → global.
6. Send: the variables are replaced by their values.

![A request using variables](images/en/tutorial-variables.webp)

Hover a variable to see its value and scope; the Variables tab of the right panel shows every variable at once.

## 7. A test script

1. Save a GET request for `{{base}}/json` in the collection (e.g. `Get JSON`).
2. In the **Scripts** part choose **Post-response (Tests)**.
3. Click Status code is 200 in the Snippets on the right, or write it yourself.

```javascript
pm.test("Status code is 200", function () {
    pm.response.to.have.status(200);
});
pm.test("Body is JSON", function () {
    pm.response.to.be.json;
});
pm.test("Response time below 500 ms", function () {
    pm.expect(pm.response.responseTime).to.be.below(500);
});
```

![The Post-response script](images/en/tutorial-test.webp)

4. Send and open the **Test Results** part of the response. Filter by Passed, Failed and Skipped; the Tests tab of the bottom panel shows the same results.

![Test Results](images/en/tutorial-test-results.webp)

To hand a value to the next request, store it in the Post-response script — `pm.environment.set("id", pm.response.json().id);` — and use `{{id}}` in the next request. A Pre-request script runs just before sending, e.g. to add headers or a signature.

## 8. The Collection Runner

Run every request and test of the collection at once.

1. Right-click the collection in the sidebar and choose **Run collection** (or Ctrl+R, or the toolbar).
2. On the left of the Collection Runner tab set the Environment (`Local`), the Iterations and the Delay, and pick the requests in the Run order.
3. Press **Run "Local test server"**.

![Collection Runner results](images/en/tutorial-runner.webp)

The results list every request per iteration with its status, time and tests. A click on a row unfolds the request and response; Export results saves them. With a CSV or JSON Data file the run repeats once per row and the columns are used as `{{column}}`. Performance test on the toolbar puts load on the same requests with virtual users.

## 9. Examples and a mock server

A mock server answers with saved examples, so a front end can be built before the real server exists.

1. Send the `Get JSON` request, then choose More › **Save as example** on the response and name it (e.g. `Success example`). The Examples button of the request counts it, and the example tab edits its status, headers and body.

![A saved example](images/en/tutorial-example.webp)

2. Right-click the collection in the sidebar and choose **Mock this collection** (or New mock server on the toolbar).
3. Choose the collection, keep the port at 0 (any) and press **Start**. The running address appears. With Save the address as the collection variable `{{mockUrl}}`, requests can use `{{mockUrl}}`.

![The mock server](images/en/tutorial-mock.webp)

4. In a new request, send `<mock address>/json`: the saved example comes back. Unknown paths answer 404. The Calls list of the mock server tab shows the requests that came in.

![A request to the mock server](images/en/tutorial-mock-request.webp)

In the desktop app a mock server answers on a real local port, so browsers and other programs can call it. In the web build it answers inside the app only.

## 10. Code snippets

1. Open a request with a body, such as `Send JSON`.
2. Open the **Code** tab of the right panel (the Code snippet button of the request, Ctrl+Alt+K).
3. Choose the language: cURL, JavaScript (Fetch), Python (Requests), Go, Java (OkHttp) …. Resolve variables replaces `{{base}}` by the real address.

![The code snippet (cURL)](images/en/tutorial-code.webp)

Copy takes the code; Open in a window opens the Code snippet window. Request › Copy as cURL copies to the clipboard in one go.

## 11. WebSocket

1. Choose ▾ of New request on the toolbar › **WebSocket**.
2. Type the test server's `"ws"` address (`ws://127.0.0.1:PORT/ws`) and press **Connect**. The state changes to Connected.
3. Type `hello MyPostMaster` in the Message part and press **Send**. The test server sends it back, so the sent (↑) and received (↓) messages pile up in the list.
4. Switch the kind to JSON and send `{"type":"ping","n":1}` too. Save message keeps messages you use often under Saved messages.
5. **Disconnect** closes the connection.

![WebSocket messages](images/en/tutorial-websocket.webp)

Socket.IO, Server-Sent Events (`http://127.0.0.1:PORT/sse`), MQTT, gRPC and GraphQL requests work the same way; see the real-time protocol chapters of the User's Guide.

## 12. Export

1. Press **Export…** on the toolbar.
2. Under Export choose the collection `Local test server` and under Format collection v2.1 (OpenAPI 3.0 and 3.1, a cURL shell script and HAR work too).
3. Press **Save to file** or **Copy to clipboard**.

![The Export window](images/en/tutorial-export.webp)

Environments are exported from the same window in the environment file format. Only initial values go out unless Export current values is on. All data (dump) exports every collection, environment and the globals in one file. Exported files are read back with Import… (Ctrl+O) in another MyPostMaster or any tool that reads the format.

## Next steps

- Try Bearer, Basic and OAuth 2.0 (Get New Access Token) in the Authorization part. The test server has `/bearer`, `/basic-auth/:u/:p` and an OAuth 2.0 token endpoint (`/oauth2/token`, client / secret).
- Run a collection on a schedule with a monitor, chain requests with conditions in a flow, and generate a collection from an API definition (OpenAPI).
- The keyboard shortcuts chapter of the User's Guide makes you faster.
