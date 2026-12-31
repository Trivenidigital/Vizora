// sanitize-html and MinIO load ESM-only dependencies. Match the real package
// directory even under pnpm's .pnpm/<version>/node_modules layout.
const packages = 'decode-uri-component|stream-json|stream-chain|htmlparser2|domelementtype|domhandler|domutils|dom-serializer|entities';
module.exports = {
  packages,
  transform: {
    [`/(${packages})/.+\\.js$`]: ['ts-jest', {
      tsconfig: { allowJs: true, module: 'commonjs', target: 'ES2021' },
    }],
  },
};
