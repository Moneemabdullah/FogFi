# Publishing the website

FogFi is online at **https://fogfi.vercel.app**.

It is one Vercel project named `fogfi`. FogFi has no backend: the Rust engine is part of
the website, so Vercel only delivers finished files and provides HTTPS, which phones
need for the camera.

## Publish a new version

Only a member of the Vercel team `moneems-projects` can do this. Merge the change first
and wait until `check` is green, then:

```bash
git switch main
git pull
cd web
npm ci
npm run deploy
```

`npm run deploy` builds the app on your computer and uploads only the result. Vercel
therefore needs neither Rust nor wasm-pack. Merging a pull request does not publish
anything by itself.

The first time on a computer, log in and connect the folder before `npm run deploy`:

```bash
npx vercel@69 login
npx vercel@69 link --project fogfi --scope moneems-projects
npx vercel@69 pull --environment production
```

This creates `web/.vercel/` and may create `web/.env.local` and `web/.gitignore`. They
belong only to your computer: do not commit them.

## Check it

1. Open the website and open **About** in the header: it must show the engine version.
2. Process a photo, and start the camera on a phone.
3. If you still see the old version, close all FogFi tabs and open it again.

## Go back to an older version

Open the project on vercel.com and select "Instant Rollback" for the previous
deployment. The free plan can go back only one step. For anything older, check out that
version of the code and publish it again.

## Settings

`web/vercel.json` contains the build command and the security headers. The same headers
are in `docker/nginx.conf`, so change both files together.

**Another address:** add it on vercel.com in the project under Settings, Domains. An
address that ends in `.vercel.app` is free if nobody uses it. Your own domain must be
bought. FogFi must be at the top level, not in a subfolder.

## Who can see what

Everybody who knows the address can use the website. The source code stays in the
private GitHub repository, but the browser downloads the finished JavaScript and
WebAssembly files, as on every website. Photos and videos stay on the visitor's device.
