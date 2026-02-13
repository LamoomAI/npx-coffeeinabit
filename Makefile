patch-and-publish:
	@echo "Checking npm authentication..."
	@npm whoami || (echo "Error: Not logged in to npm. Run 'npm login' first." && exit 1)
	@echo "Authenticated as: $$(npm whoami)"
	@echo "Verifying npm token in ~/.npmrc..."
	@grep -q "//registry.npmjs.org/:_authToken=" ~/.npmrc || (echo "Error: No npm token found in ~/.npmrc" && exit 1)
	@echo "Token found. Publishing..."
	npm version patch
	npm publish --access public || (echo "" && echo "❌ Publish failed! If you see a 2FA error:" && echo "   1. Go to: https://www.npmjs.com/settings/<YOUR_NPM_USERNAME>/tokens" && echo "   2. Create a 'Granular Access Token'" && echo "   3. Enable 'Bypass 2FA' permission" && echo "   4. Update ~/.npmrc with: //registry.npmjs.org/:_authToken=YOUR_NEW_TOKEN" && exit 1)

stop:
	pm2 stop "npx coffeeinabit" && pm2 delete "npx coffeeinabit" && pkill -9 -f "npm exec coffeeinabit"; pkill -9 -f "npx.*coffeeinabit"; pkill -9 -f "node.*coffeeinabit"