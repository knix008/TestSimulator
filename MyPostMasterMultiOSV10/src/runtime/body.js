// Helpers on Resolved request bodies shared by auth signers and the sandbox.

/** application/x-www-form-urlencoded encoding (spaces as %20, like Postman). */
export function formEncode(pairs) {
  return (pairs || []).map(({ key, value }) => `${encodeURIComponent(key ?? '')}=${encodeURIComponent(value ?? '')}`).join('&');
}

/** GraphQL body as the JSON text that is sent. */
export function graphqlJson(g) {
  let variables = g?.variables;
  if (typeof variables === 'string') {
    const t = variables.trim();
    if (!t) variables = undefined;
    else { try { variables = JSON.parse(t); } catch { /* sent as is */ } }
  }
  const out = { query: g?.query ?? '' };
  if (variables !== undefined) out.variables = variables;
  if (g?.operationName) out.operationName = g.operationName;
  return JSON.stringify(out);
}

/** The text of a Resolved body (raw, urlencoded, graphql); null when it cannot be known here (formdata, file). */
export function bodyText(body) {
  if (!body) return '';
  switch (body.mode) {
    case 'raw': return body.raw ?? '';
    case 'urlencoded': return formEncode(body.urlencoded);
    case 'graphql': return graphqlJson(body.graphql);
    case 'file': return body.file?.content ?? null;
    case 'formdata': return null;
    default: return '';
  }
}

export const RAW_CONTENT_TYPES = { json: 'application/json', text: 'text/plain', javascript: 'application/javascript', html: 'text/html', xml: 'application/xml' };
