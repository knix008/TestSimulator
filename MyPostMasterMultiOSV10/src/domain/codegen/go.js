// Go: net/http.
import { goStr, commonOptions, urlencodedString } from './util.js';

const I = (o) => (o.indentType === 'Tab' ? '\t' : ' '.repeat(Number(o.indentCount ?? 2)));
export const goOptions = commonOptions(2, [], {}).map((x) => (x.id === 'indentType' ? { ...x, default: 'Tab' } : x.id === 'indentCount' ? { ...x, default: 1 } : x));

export function go(r, o) {
  const t = I(o);
  const b = r.body;
  const imports = new Set(['fmt', 'net/http', 'io']);
  const body = [];
  let reader = 'nil';
  if (b?.mode === 'raw') { imports.add('strings'); body.push(`payload := strings.NewReader(${goStr(b.raw)})`, ''); reader = 'payload'; }
  else if (b?.mode === 'urlencoded') { imports.add('strings'); body.push(`payload := strings.NewReader(${goStr(urlencodedString(b.urlencoded))})`, ''); reader = 'payload'; }
  else if (b?.mode === 'file') { imports.add('os'); body.push(`payload, err := os.Open(${goStr(b.file.src)})`, 'if err != nil {', `${t}fmt.Println(err)`, `${t}return`, '}', 'defer payload.Close()', ''); reader = 'payload'; }
  else if (b?.mode === 'formdata') {
    imports.add('bytes'); imports.add('mime/multipart');
    body.push('payload := &bytes.Buffer{}', 'writer := multipart.NewWriter(payload)');
    let n = 0;
    for (const p of b.formdata) {
      if (p.type === 'file') {
        imports.add('os'); imports.add('path/filepath'); imports.add('net/textproto');
        n++;
        body.push(`file${n}, errFile${n} := os.Open(${goStr(p.src)})`, `if errFile${n} != nil {`, `${t}fmt.Println(errFile${n})`, `${t}return`, '}', `defer file${n}.Close()`);
        body.push(`h${n} := make(textproto.MIMEHeader)`);
        body.push(`h${n}.Set("Content-Disposition", fmt.Sprintf(\`form-data; name="%s"; filename="%s"\`, ${goStr(p.key)}, filepath.Base(${goStr(p.src)})))`);
        body.push(`h${n}.Set("Content-Type", ${goStr(p.contentType || 'application/octet-stream')})`);
        body.push(`part${n}, errFile${n} := writer.CreatePart(h${n})`, `if errFile${n} != nil {`, `${t}fmt.Println(errFile${n})`, `${t}return`, '}');
        body.push(`_, errFile${n} = io.Copy(part${n}, file${n})`, `if errFile${n} != nil {`, `${t}fmt.Println(errFile${n})`, `${t}return`, '}');
      } else if (p.contentType) {
        imports.add('net/textproto');
        n++;
        body.push(`h${n} := make(textproto.MIMEHeader)`, `h${n}.Set("Content-Disposition", fmt.Sprintf(\`form-data; name="%s"\`, ${goStr(p.key)}))`, `h${n}.Set("Content-Type", ${goStr(p.contentType)})`);
        body.push(`part${n}, _ := writer.CreatePart(h${n})`, `part${n}.Write([]byte(${goStr(p.value)}))`);
      } else body.push(`_ = writer.WriteField(${goStr(p.key)}, ${goStr(p.value)})`);
    }
    body.push('err := writer.Close()', 'if err != nil {', `${t}fmt.Println(err)`, `${t}return`, '}', '');
    reader = 'payload';
  }
  const lines = [];
  lines.push(`url := ${goStr(r.url)}`, `method := ${goStr(r.method)}`, '');
  lines.push(...body);
  const client = [];
  if (r.timeout) { imports.add('time'); client.push(`${t}Timeout: ${r.timeout} * time.Millisecond,`); }
  if (!r.followRedirect) client.push(`${t}CheckRedirect: func(req *http.Request, via []*http.Request) error {`, `${t}${t}return http.ErrUseLastResponse`, `${t}},`);
  lines.push(client.length ? `client := &http.Client{\n${client.join('\n')}\n}` : 'client := &http.Client{}');
  lines.push(`req, err := http.NewRequest(method, url, ${reader})`, '', 'if err != nil {', `${t}fmt.Println(err)`, `${t}return`, '}');
  for (const h of r.headers) lines.push(`req.Header.Add(${goStr(h.key)}, ${goStr(h.value)})`);
  if (b?.mode === 'formdata') lines.push('req.Header.Set("Content-Type", writer.FormDataContentType())');
  lines.push('', 'res, err := client.Do(req)', 'if err != nil {', `${t}fmt.Println(err)`, `${t}return`, '}', 'defer res.Body.Close()', '');
  lines.push('body, err := io.ReadAll(res.Body)', 'if err != nil {', `${t}fmt.Println(err)`, `${t}return`, '}', 'fmt.Println(string(body))');
  const imp = [...imports].sort();
  return `package main\n\nimport (\n${imp.map((x) => `${t}"${x}"`).join('\n')}\n)\n\nfunc main() {\n\n${lines.map((l) => (l ? l.split('\n').map((x) => t + x).join('\n') : '')).join('\n')}\n}\n`;
}
