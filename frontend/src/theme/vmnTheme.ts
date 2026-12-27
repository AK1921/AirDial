import { defineTheme } from '@astryxdesign/core/theme';

export const vmnTheme = defineTheme({
  name: 'vmn-midnight',
  color: {
    accent: ['#6355EB', '#7567F8'],
    neutralStyle: 'cool',
    contrast: 'standard',
  },
  radius: {
    base: 4,
    multiplier: 1.25,
  },
  motion: {
    tempo: 1,
    character: 'crisp',
  },
});
