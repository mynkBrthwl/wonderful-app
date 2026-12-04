// Simple script to help export handwriting from the browser
console.log('📝 Handwriting Export Instructions:');
console.log('');
console.log('1. Open the Wonderful App: http://localhost:8080');
console.log('2. Open browser developer tools (F12)');
console.log('3. Go to the Console tab');
console.log('4. Paste and run the following commands:');
console.log('');
console.log('// Export all handwriting');
console.log('const hands = JSON.parse(localStorage.getItem(\'wonderfulapp.hands.v1\'));');
console.log('console.log(JSON.stringify(hands, null, 2));');
console.log('');
console.log('// Or export specific hand (replace HAND_ID)');
console.log('const hands = JSON.parse(localStorage.getItem(\'wonderfulapp.hands.v1\'));');
console.log('const hand = hands.hands.find(h => h.id === \'HAND_ID\');');
console.log('console.log(JSON.stringify(hand, null, 2));');
console.log('');
console.log('5. Copy the JSON output and save it to a file');
console.log('6. Use this file for your iOS build');