import firebaseRulesPlugin from '@firebase/eslint-plugin-security-rules';

export default [
  {
    ignores: ['dist/**/*', 'node_modules/**/*', 'indodata-collector/**/*'],
  },
  firebaseRulesPlugin.configs['flat/recommended'],
];
