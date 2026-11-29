// The small GraphQL API served at /graphql by the test HTTP server (books and authors).
import { buildSchema, graphql } from 'graphql';

export const SDL = `
"""Something with an id."""
interface Node { id: ID! }

enum Genre { FICTION SCIENCE HISTORY POETRY }

"""A book in the library."""
type Book implements Node {
  id: ID!
  title: String!
  year: Int
  genre: Genre!
  tags: [String!]!
  rating: Float
  author: Author!
  isbn: String @deprecated(reason: "Use isbn13.")
  isbn13: String
}

type Author implements Node {
  id: ID!
  name: String!
  born: Int
  books(genre: Genre): [Book!]!
}

union SearchResult = Book | Author

input BookInput {
  title: String!
  year: Int
  genre: Genre = FICTION
  authorId: ID!
  tags: [String!]
}

type Query {
  "All books, optionally by genre."
  books(genre: Genre, limit: Int = 10): [Book!]!
  book(id: ID!): Book
  authors: [Author!]!
  author(id: ID!): Author
  search(text: String!): [SearchResult!]!
  node(id: ID!): Node
  hello(name: String = "world"): String!
}

type Mutation {
  addBook(input: BookInput!): Book!
  deleteBook(id: ID!): Boolean!
}
`;

export function createGraphql() {
  const authors = [
    { id: 'a1', name: 'Ursula K. Le Guin', born: 1929 },
    { id: 'a2', name: 'Carl Sagan', born: 1934 },
    { id: 'a3', name: 'Mary Beard', born: 1955 },
  ];
  const books = [
    { id: 'b1', title: 'A Wizard of Earthsea', year: 1968, genre: 'FICTION', tags: ['fantasy'], rating: 4.6, authorId: 'a1', isbn13: '9780547773742' },
    { id: 'b2', title: 'The Left Hand of Darkness', year: 1969, genre: 'FICTION', tags: ['sf'], rating: 4.5, authorId: 'a1', isbn13: '9780441478125' },
    { id: 'b3', title: 'Cosmos', year: 1980, genre: 'SCIENCE', tags: ['space', 'classic'], rating: 4.8, authorId: 'a2', isbn13: '9780345539434' },
    { id: 'b4', title: 'SPQR', year: 2015, genre: 'HISTORY', tags: ['rome'], rating: 4.3, authorId: 'a3', isbn13: '9781631492228' },
  ];
  let next = 5;
  const authorObj = (a) => a && ({ __typename: 'Author', ...a, books: ({ genre }) => books.filter((b) => b.authorId === a.id && (!genre || b.genre === genre)).map(bookObj) });
  const bookObj = (b) => b && ({ __typename: 'Book', ...b, isbn: b.isbn13?.slice(3), author: () => authorObj(authors.find((a) => a.id === b.authorId)) });
  const schema = buildSchema(SDL);
  const root = {
    books: ({ genre, limit = 10 }) => books.filter((b) => !genre || b.genre === genre).slice(0, limit).map(bookObj),
    book: ({ id }) => bookObj(books.find((b) => b.id === id)) ?? null,
    authors: () => authors.map(authorObj),
    author: ({ id }) => authorObj(authors.find((a) => a.id === id)) ?? null,
    search: ({ text }) => { const t = text.toLowerCase(); return [...books.filter((b) => b.title.toLowerCase().includes(t)).map(bookObj), ...authors.filter((a) => a.name.toLowerCase().includes(t)).map(authorObj)]; },
    node: ({ id }) => bookObj(books.find((b) => b.id === id)) ?? authorObj(authors.find((a) => a.id === id)) ?? null,
    hello: ({ name }) => `Hello, ${name}!`,
    addBook: ({ input }) => {
      if (!authors.some((a) => a.id === input.authorId)) throw new Error(`no author ${input.authorId}`);
      const b = { id: `b${next++}`, title: input.title, year: input.year ?? null, genre: input.genre ?? 'FICTION', tags: input.tags ?? [], rating: null, authorId: input.authorId, isbn13: null };
      books.push(b);
      return bookObj(b);
    },
    deleteBook: ({ id }) => { const i = books.findIndex((b) => b.id === id); if (i < 0) return false; books.splice(i, 1); return true; },
  };
  return {
    schema,
    execute: ({ query, variables, operationName }) => graphql({ schema, source: String(query ?? ''), rootValue: root, variableValues: variables ?? undefined, operationName: operationName ?? undefined }),
  };
}
