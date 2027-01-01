# The text editor component

`../codemirror.js` is CodeMirror 6 (MIT licence, <https://codemirror.net>) bundled into one module: exactly the
parts named in `entry.js`. The bundle is kept in the repository, so building MyOmniDocs needs no Node.js.

To renew it (only when a version is raised): copy this folder somewhere outside the project, run
`npm install` and `npm run bundle` there, and bring the new `codemirror.js` back here.
