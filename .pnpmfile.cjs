// These optional integrations otherwise pull test and schema tools into the
// server's production install. Workspace devDependencies still provide them.
module.exports = {
  hooks: {
    readPackage(pkg) {
      if (pkg.name !== 'better-auth' && pkg.name !== '@rotorsoft/act') return pkg;
      const tools = pkg.name === 'better-auth' ? ['vitest', 'drizzle-kit'] : ['vitest'];
      for (const name of tools) {
        if (pkg.peerDependenciesMeta?.[name]?.optional) {
          delete pkg.peerDependencies[name];
          delete pkg.peerDependenciesMeta[name];
        }
      }
      return pkg;
    },
  },
};
