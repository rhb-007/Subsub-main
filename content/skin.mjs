// The marketing site's shared skin, loaded LAST in every page's head so it
// wins over the page's own styles on order (see /site-skin.css). The root
// pages carry these two lines by hand, because the site has no build step;
// test:siteskin keeps them in step with this.
export const SKIN_TAGS = `<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Inter+Tight:wght@500;600;700&family=JetBrains+Mono:wght@500;600&display=swap">
<link rel="stylesheet" href="/site-skin.css">`;
