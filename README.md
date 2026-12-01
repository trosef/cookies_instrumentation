Cookies Consent Experiment
- Before running the script install node.js and google chrome
- Install playwright
```
npm playwright
```
- Use the following command to run the script
```
node experiment.js <website_url> <consent_choice> <trial_number>
```
- Example Usage
```
node experiment.js https://ikea.com accept 1
```
Cookies Experiment Continued
- Use the following command to run the persistence script
```
node persistence.js <website_url> <consent_choice> <trial_number>
```
