#!/usr/bin/env node

// Script to export handwriting and prepare it for iOS build
const fs = require('fs');
const path = require('path');

// Read the current handwriting state from localStorage
function exportHandwriting() {
    const wwwPath = path.join(__dirname, 'www');
    const indexPath = path.join(wwwPath, 'index.html');
    
    if (!fs.existsSync(indexPath)) {
        console.error('❌ Built app not found. Run npm run build first.');
        process.exit(1);
    }
    
    console.log('📝 Exporting handwriting...');
    
    // Create a simple HTML page to extract handwriting
    const extractorHtml = `
<!DOCTYPE html>
<html>
<head>
    <title>Handwriting Exporter</title>
    <script src="src/js/handwriting.js"></script>
</head>
<body>
    <script>
        try {
            // Import the handwriting functions
            const { listHands, exportHand, getActiveHandId } = window;
            
            const hands = listHands();
            const activeId = getActiveHandId();
            const activeHand = hands.find(h => h.id === activeId);
            
            if (activeHand && !activeHand.builtin) {
                const exported = exportHand(activeId);
                if (exported) {
                    console.log('HANDWRITING_EXPORT:' + exported);
                } else {
                    console.log('NO_HANDWRITING: No custom handwriting found');
                }
            } else {
                console.log('NO_HANDWRITING: Built-in handwriting is active');
            }
        } catch (error) {
            console.log('EXPORT_ERROR:' + error.message);
        }
    </script>
</body>
</html>
    `;
    
    const extractorPath = path.join(wwwPath, 'export-handwriting.html');
    fs.writeFileSync(extractorPath, extractorHtml);
    
    console.log('✅ Extractor page created. Open http://localhost:8080/export-handwriting.html');
    console.log('📋 Then check browser console for the exported handwriting JSON');
}

// Function to create preloaded handwriting for iOS
function createPreloadedHandwriting(handwritingJson) {
    if (!handwritingJson) {
        console.log('❌ No handwriting JSON provided');
        return;
    }
    
    try {
        const hand = JSON.parse(handwritingJson);
        
        // Create a preload script for iOS
        const preloadScript = `
// Preloaded handwriting for iOS build
if (typeof localStorage !== 'undefined') {
    const preloadedHands = ${JSON.stringify({
        hands: [hand],
        activeId: hand.id
    }, null, 2)};
    
    // Initialize on app load
    setTimeout(() => {
        try {
            const current = localStorage.getItem('wonderfulapp.hands.v1');
            if (!current) {
                localStorage.setItem('wonderfulapp.hands.v1', JSON.stringify(preloadedHands));
                console.log('✅ Preloaded handwriting installed');
            }
        } catch (error) {
            console.error('Failed to preload handwriting:', error);
        }
    }, 1000);
}
        `;
        
        const preloadPath = path.join(__dirname, 'preload-handwriting.js');
        fs.writeFileSync(preloadPath, preloadScript);
        
        console.log('✅ Preload script created: preload-handwriting.js');
        console.log('📦 Add this to your iOS build process');
        
    } catch (error) {
        console.error('❌ Invalid handwriting JSON:', error.message);
    }
}

// Main execution
if (process.argv[2] === 'create-preload' && process.argv[3]) {
    createPreloadedHandwriting(process.argv[3]);
} else {
    exportHandwriting();
}