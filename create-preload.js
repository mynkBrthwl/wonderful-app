#!/usr/bin/env node

// Script to create preload file from exported handwriting JSON
const fs = require('fs');
const path = require('path');

if (process.argv.length < 3) {
    console.log('Usage: node create-preload.js <handwriting-json-file>');
    console.log('Example: node create-preload.js my-handwriting.json');
    process.exit(1);
}

const jsonFile = process.argv[2];

if (!fs.existsSync(jsonFile)) {
    console.error(`❌ File not found: ${jsonFile}`);
    process.exit(1);
}

try {
    // Read the JSON file
    const jsonData = fs.readFileSync(jsonFile, 'utf8');
    const handwritingData = JSON.parse(jsonData);
    
    // Extract the first custom hand (non-builtin)
    const customHand = handwritingData.hands.find(h => !h.builtin);
    
    if (!customHand) {
        console.error('❌ No custom handwriting found in the JSON file');
        process.exit(1);
    }
    
    // Create the preload script
    const preloadScript = `// Handwriting Preload Script for iOS App
// Auto-generated from: ${path.basename(jsonFile)}

(function() {
    'use strict';
    
    // Preloaded handwriting data
    const preloadedHandwriting = ${JSON.stringify({
        hands: [customHand],
        activeId: customHand.id
    }, null, 4)};
    
    // Wait for the app to load
    document.addEventListener('DOMContentLoaded', function() {
        setTimeout(function() {
            try {
                // Check if handwriting already exists
                const current = localStorage.getItem('wonderfulapp.hands.v1');
                
                if (!current) {
                    // No existing handwriting, preload ours
                    localStorage.setItem('wonderfulapp.hands.v1', JSON.stringify(preloadedHandwriting));
                    console.log('✅ Custom handwriting preloaded successfully');
                    
                    // Also set as default in settings
                    if (window.ctx && window.ctx.settings) {
                        const settings = window.ctx.settings();
                        settings.handwriting = true;
                        settings.handId = '${customHand.id}';
                        window.ctx.saveSettings();
                    }
                } else {
                    console.log('ℹ️ Handwriting already exists, not overwriting');
                }
            } catch (error) {
                console.error('❌ Failed to preload handwriting:', error);
            }
        }, 1000);
    });
})();`;
    
    // Write the preload file
    fs.writeFileSync('preload-handwriting.js', preloadScript);
    
    console.log('✅ Preload file created: preload-handwriting.js');
    console.log(`📝 Handwriting: ${customHand.name}`);
    console.log(`🔢 Characters: ${Object.keys(customHand.chars || {}).length}`);
    console.log('');
    console.log('📦 To use in iOS build:');
    console.log('  1. cp preload-handwriting.js www/');
    console.log('  2. Add <script src="preload-handwriting.js"></script> to index.html');
    console.log('  3. npm run build');
    console.log('  4. npx cap sync ios');
    
} catch (error) {
    console.error('❌ Error creating preload file:', error.message);
    process.exit(1);
}