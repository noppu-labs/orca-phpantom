# Listing images

`cover.html` and `icon.html` are the sources of `images/cover.png` and `images/icon.png`, the cover and icon of the plugin's page in Orca's plugin directory. Render them with headless Chrome at device scale 1:

```sh
chrome --headless=new --hide-scrollbars --force-device-scale-factor=1 \
  --window-size=1600,1000 --screenshot=images/cover.png docs/listing/cover.html
chrome --headless=new --hide-scrollbars --force-device-scale-factor=1 \
  --window-size=512,512 --screenshot=icon-512.png docs/listing/icon.html
sips -s format png -Z 256 icon-512.png --out images/icon.png
```

The icon is rendered at 512 and scaled to 256, because headless Chrome will not open a window that narrow. Any resizer will do in place of `sips`. Orca shows the icon at 64 px and rounds its corners, so the tile fills the square.

`social-preview.html` is the source of `docs/images/social-preview.png`, the image of the plugin's page on toolkit.noppu.com, named in `docs/toolkit-page.yaml`. It is 1280x640 and renders the same way:

```sh
chrome --headless=new --hide-scrollbars --force-device-scale-factor=1 \
  --window-size=1280,640 --screenshot=docs/images/social-preview.png docs/listing/social-preview.html
```

The editor in the cover and in the social preview is a 1:1 crop of `images/hover.png`. Change the crop in `.code div` of each file if that screenshot changes. See [THIRD_PARTY_NOTICES.md](../../THIRD_PARTY_NOTICES.md) for the PHP logo and the framework marks.
