// The whole site and the admin panel run in this one Netlify Function (see src/netlify/runtime.js).
// Files in the publish folder (css, js, fonts, images) are served directly and never reach it.
export { default } from '../../src/netlify/handler.js';

export const config = {
  path: ['/', '/*'],
  preferStatic: true,
};
