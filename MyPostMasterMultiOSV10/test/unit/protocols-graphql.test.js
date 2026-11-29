// GraphQL helpers (src/protocols/graphql.js): introspection against the test server's /graphql, SDL, explorer tree,
// query builder (runs the built query), validation positions and cursor completions.
import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import {
  INTROSPECTION_QUERY, buildQueryForField, completions, exampleInputValue, introspect, schemaFromIntrospection, schemaFromSdl, typeTree, validateQuery,
} from '../../src/protocols/graphql.js';
import { fromUtf8 } from '../../src/protocols/bytes.js';
import T, { closeAll } from '../servers/node-transports.mjs';
import { SDL } from '../servers/graphql-schema.mjs';
import { startServers, stopServers } from '../servers/run.mjs';

let urls;
let schema;
before(async () => { ({ urls } = await startServers({ only: ['http'] })); ({ schema } = await introspect(T.http, { url: urls.graphql })); });
after(async () => { await closeAll(); await stopServers(); });

const post = async (body) => JSON.parse(fromUtf8((await T.http.request({ method: 'POST', url: urls.graphql, headers: [['Content-Type', 'application/json']], body: JSON.stringify(body) })).body));
const labels = (items) => items.map((i) => i.label);
const at = (text) => { const i = text.indexOf('|'); return [text.slice(0, i) + text.slice(i + 1), i]; };

describe('schema', () => {
  test('introspection over HTTP and from JSON, same as the SDL', async () => {
    assert.equal(schema.getQueryType().name, 'Query');
    assert.equal(schema.getMutationType().name, 'Mutation');
    const json = await post({ query: INTROSPECTION_QUERY });
    const again = schemaFromIntrospection(json);
    assert.deepEqual(Object.keys(again.getTypeMap()).sort(), Object.keys(schemaFromSdl(SDL).getTypeMap()).sort());
    assert.ok(schemaFromIntrospection(JSON.stringify(json.data)).getType('Book'));
    assert.throws(() => schemaFromIntrospection({ errors: [{ message: 'introspection disabled' }] }), /introspection disabled/);
    assert.throws(() => schemaFromSdl('type Query { x: Missing }'), /Missing/);
  });

  test('typeTree for the explorer', () => {
    const tree = typeTree(schema);
    assert.equal(tree.query, 'Query'); assert.equal(tree.mutation, 'Mutation'); assert.equal(tree.subscription, null);
    assert.ok(!tree.types.some((t) => t.name.startsWith('__')));
    const book = tree.types.find((t) => t.name === 'Book');
    assert.equal(book.kind, 'OBJECT');
    assert.deepEqual(book.interfaces, ['Node']);
    assert.equal(book.description, 'A book in the library.');
    const isbn = book.fields.find((f) => f.name === 'isbn');
    assert.equal(isbn.deprecated, true); assert.equal(isbn.deprecationReason, 'Use isbn13.');
    assert.equal(book.fields.find((f) => f.name === 'tags').type, '[String!]!');
    const books = tree.types.find((t) => t.name === 'Query').fields.find((f) => f.name === 'books');
    assert.deepEqual(books.args.map((a) => [a.name, a.type, a.defaultValue, a.required]), [['genre', 'Genre', undefined, false], ['limit', 'Int', '10', false]]);
    assert.equal(books.description, 'All books, optionally by genre.');
    assert.deepEqual(tree.types.find((t) => t.name === 'SearchResult').possibleTypes.sort(), ['Author', 'Book']);
    assert.deepEqual(tree.types.find((t) => t.name === 'Genre').enumValues.map((v) => v.name), ['FICTION', 'SCIENCE', 'HISTORY', 'POETRY']);
    assert.ok(tree.types.find((t) => t.name === 'BookInput').inputFields.find((f) => f.name === 'title').required);
    assert.equal(tree.types.find((t) => t.name === 'String').builtin, true);
    assert.ok(tree.directives.some((d) => d.name === 'include'));
  });
});

describe('query builder', () => {
  test('query with arguments as variables, nested selection, runs on the server', async () => {
    const b = buildQueryForField(schema, 'query', 'books', 2);
    assert.match(b.query, /^query Books\(\$genre: Genre, \$limit: Int\) \{\n {2}books\(genre: \$genre, limit: \$limit\) \{/);
    assert.match(b.query, /author \{\n\s+id\n\s+name\n\s+born\n\s+\}/);
    assert.doesNotMatch(b.query, /books \{[^}]*books/, 'depth limit');
    assert.deepEqual(b.variables, { genre: 'FICTION', limit: 0 });
    assert.deepEqual(validateQuery(schema, b.query), []);
    const r = await post({ query: b.query, variables: { genre: 'SCIENCE', limit: 5 }, operationName: b.operationName });
    assert.equal(r.errors, undefined);
    assert.equal(r.data.books[0].title, 'Cosmos');
    assert.equal(r.data.books[0].author.name, 'Carl Sagan');
  });

  test('unions get inline fragments; mutation with an input object', async () => {
    const s = buildQueryForField(schema, 'query', 'search', 2);
    assert.match(s.query, /__typename/);
    assert.match(s.query, /\.\.\. on Book \{/);
    assert.match(s.query, /\.\.\. on Author \{/);
    assert.deepEqual(validateQuery(schema, s.query), []);
    const m = buildQueryForField(schema, 'mutation', 'addBook', 1);
    assert.match(m.query, /^mutation AddBook\(\$input: BookInput!\)/);
    assert.deepEqual(m.variables.input, { title: '', year: 0, genre: 'FICTION', authorId: '', tags: [''] });
    assert.deepEqual(validateQuery(schema, m.query), []);
    const r = await post({ query: m.query, variables: { input: { title: 'New', authorId: 'a2', genre: 'SCIENCE' } } });
    assert.equal(r.data.addBook.title, 'New');
    assert.equal(r.data.addBook.genre, 'SCIENCE');
    const node = buildQueryForField(schema, 'Query', 'node', 1);
    assert.match(node.query, /__typename\n\s+id/);
    assert.throws(() => buildQueryForField(schema, 'query', 'nope'), /no field nope/);
    assert.deepEqual(exampleInputValue(schema.getType('BookInput')).tags, ['']);
  });
});

describe('validation', () => {
  test('syntax errors with line and column', () => {
    const d = validateQuery(schema, 'query {\n  books {\n    title\n');
    assert.equal(d.length, 1);
    assert.match(d[0].message, /Syntax Error/);
    assert.equal(d[0].line, 4);
    assert.deepEqual(validateQuery(null, '{ anything }'), [], 'no schema: syntax only');
  });
  test('schema errors: unknown field, missing argument, wrong type, deprecation is not an error', () => {
    const d = validateQuery(schema, '{\n  books { titel }\n  book { id }\n  b1: books(limit: "x") { id }\n  b2: books { isbn }\n}');
    const msgs = d.map((x) => `${x.line}:${x.column} ${x.message}`);
    assert.ok(msgs.some((m) => /^2:11 Cannot query field "titel" on type "Book"/.test(m)), msgs.join('\n'));
    assert.ok(msgs.some((m) => /^3:3 Field "book" argument "id" of type "ID!" is required/.test(m)), msgs.join('\n'));
    assert.ok(msgs.some((m) => /^4:20 Int cannot represent non-integer value: "x"/.test(m)), msgs.join('\n'));
    assert.equal(d.length, 3);
  });
});

describe('completions', () => {
  test('top level keywords', () => {
    assert.deepEqual(labels(completions(schema, '')), ['query', 'mutation', 'subscription', 'fragment']);
    assert.deepEqual(labels(completions(schema, 'mu')), ['mutation']);
  });
  test('root fields, nested fields by type, prefix filter', () => {
    const [q1, o1] = at('{ | }');
    assert.ok(labels(completions(schema, q1, o1)).includes('books'));
    const root = completions(schema, q1, o1).find((i) => i.label === 'book');
    assert.deepEqual(root, { label: 'book', detail: 'Book', type: 'field', documentation: '', deprecated: false });
    const [q2, o2] = at('query Q { books { author { na| } } }');
    assert.deepEqual(labels(completions(schema, q2, o2)), ['name']);
    const [q3, o3] = at('mutation { addBook(input: {}) { i| } }');
    assert.deepEqual(labels(completions(schema, q3, o3)), ['id', 'isbn', 'isbn13']);
    assert.equal(completions(schema, q3, o3).find((i) => i.label === 'isbn').deprecated, true);
    const [q4, o4] = at('{ a: books { tit| } }');
    assert.deepEqual(labels(completions(schema, q4, o4)), ['title'], 'after an alias');
  });
  test('arguments, enum values, variables, input object fields', () => {
    const [q1, o1] = at('{ books(| }');
    assert.deepEqual(labels(completions(schema, q1, o1)), ['genre', 'limit']);
    const [q2, o2] = at('{ books(genre: FICTION, | }');
    assert.deepEqual(labels(completions(schema, q2, o2)), ['limit']);
    const [q3, o3] = at('{ books(genre: |) { id } }');
    assert.deepEqual(labels(completions(schema, q3, o3)), ['FICTION', 'SCIENCE', 'HISTORY', 'POETRY', 'null']);
    const [q4, o4] = at('query ($g: Genre, $n: Int!) { books(genre: $|) { id } }');
    assert.deepEqual(labels(completions(schema, q4, o4)), ['$g', '$n']);
    const [q5, o5] = at('mutation { addBook(input: { title: "x", | }) { id } }');
    assert.deepEqual(labels(completions(schema, q5, o5)), ['year', 'genre', 'authorId', 'tags']);
    const [q6, o6] = at('mutation { addBook(input: { genre: P| }) { id } }');
    assert.deepEqual(labels(completions(schema, q6, o6)), ['POETRY']);
    const [q7, o7] = at('{ book(id: "a,(b)") { | } }');
    assert.ok(labels(completions(schema, q7, o7)).includes('title'), 'strings with punctuation are skipped');
  });
  test('variable types, fragments, directives, comments', () => {
    const [q1, o1] = at('query ($x: | ) { books { id } }');
    const types = labels(completions(schema, q1, o1));
    assert.ok(types.includes('Genre') && types.includes('BookInput') && types.includes('Int'));
    assert.ok(!types.includes('Book'), 'output types are not variable types');
    const [q2, o2] = at('{ search(text: "a") { ... on | } }');
    assert.deepEqual(labels(completions(schema, q2, o2)).sort(), ['Author', 'Book', 'SearchResult']);
    const [q3, o3] = at('{ search(text: "a") { ... on Author { b| } } }');
    assert.deepEqual(labels(completions(schema, q3, o3)), ['born', 'books']);
    const [q4, o4] = at('fragment F on Book { title }\n{ books { ...| } }');
    assert.deepEqual(labels(completions(schema, q4, o4)), ['on', 'F']);
    const [q5, o5] = at('fragment F on | ');
    assert.ok(labels(completions(schema, q5, o5)).includes('Book'));
    const [q6, o6] = at('{ books @| { id } }');
    assert.ok(labels(completions(schema, q6, o6)).includes('skip'));
    const [q7, o7] = at('{ books { # a comment {\n | } }');
    assert.ok(labels(completions(schema, q7, o7)).includes('title'));
    assert.deepEqual(completions(schema, '{ book(id: "abc|', 15), [], 'inside a string');
  });
});
