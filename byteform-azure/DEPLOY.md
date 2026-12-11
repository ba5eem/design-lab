# Deploy Cyclebyte.dev

The site ships as prebuilt static files. Serve the directory containing `index.html` and `staticwebapp.config.json` as the web root.

## Run locally

From that directory, start a local HTTP server with Python 3.

```sh
python3 -m http.server 3000
```

Open `http://localhost:3000/`.

## Publish to Azure Static Web Apps

1. Create an Azure Static Web Apps resource. Select **Other** for the deployment source when deploying from the command line.
2. In the resource overview, select **Manage deployment token**. Set the token in your shell as `SWA_CLI_DEPLOYMENT_TOKEN`.
3. From the directory containing `index.html`, run the Azure Static Web Apps CLI with Node.js installed.

   ```sh
   npx --yes --package @azure/static-web-apps-cli@latest swa deploy . --env production
   ```

4. Open the Azure-generated URL. To use `cyclebyte.dev`, add the domain under **Custom domains** and apply the DNS records Azure supplies.

If you use Azure’s GitHub Action, set `app_location` to the repository-relative directory containing `index.html`, `skip_app_build` to `true`, and `output_location` to `""`.
