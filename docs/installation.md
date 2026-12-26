# Installation for a Jira administrator

## If the publisher provides an installation link

1. Open the link as a Jira site administrator. Select your Jira Cloud site, review the requested Jira read permission, and install the app.
2. Open a Jira software project and choose **Release Evidence** in project navigation. Use the navigation overflow if it is hidden.
3. Select a Fix Version and choose **Import results**. Ask the project administrator to enable Releases and create a version if your project has none.

The installation link is the supported administrator path for a shared Forge app. A developer account, local CLI, CI secret, and Jira testing add-on are unnecessary for this path. The current candidate has no installation link, so this path is documented and awaiting live acceptance. [Atlassian Forge distribution](https://developer.atlassian.com/platform/forge/distribute-your-apps/)

## Setup for the publisher

Only after distribution and rights approval, use the [Forge CLI setup guide](https://developer.atlassian.com/platform/forge/getting-started/) and register an app in a developer space you control. The supplied manifest deliberately has no app ID. Use `forge register` from the directory containing the manifest. The CLI writes the new app identity. Keep that identity in private publisher configuration. [Forge register command](https://developer.atlassian.com/platform/forge/cli-reference/register/)

Build the resources with `npm ci` and `npm run build`, then run `forge lint` on the registered app. Once authorized to deploy, deploy to production and configure Jira-only sharing under **Distribution** in the developer console. Give the administrator the resulting install link. Select the appropriate organization restriction for your audience.

An installation link and a Marketplace listing are different distribution mechanisms. No Marketplace listing has been verified for this candidate.

