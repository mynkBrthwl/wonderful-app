#!/usr/bin/env node

// Script to help extract handwriting data from Wonderful App
const fs = require('fs');
const path = require('path');
const { exec } = require('child_process');

console.log('🔍 Extracting handwriting data from Wonderful App...\n');

// Method 1: Check if we can access localStorage via browser automation
console.log('📋 Method 1: Browser automation approach');

// Create a simple HTML file to extract data
const extractorHtml = `<!DOCTYPE html>
<html>
<head>
    <title>Handwriting Data Extractor</title>
    <script>
        function extractHandwriting() {
            try {
                const data = localStorage.getItem('wonderfulapp.hands.v1');
                if (data) {
                    console.log('HANDWRITING_DATA:' + data);
                    // Also try to save to file
                    try {
                        const blob = new Blob([data], {type: 'application/json'});
                        const url = URL.createObjectURL(blob);
                        const a = document.createElement('a');
                        a.href = url;
                        a.download = 'handwriting-export.json';
                        a.click();
                        URL.revokeObjectURL(url);
                    } catch (fileError) {
                        console.log('FILE_SAVE_ERROR:' + fileError.message);
                    }
                } else {
                    console.log('NO_DATA: No handwriting data found in localStorage');
                }
            } catch (error) {
                console.log('EXTRACTION_ERROR:' + error.message);
            }
        }
        
        // Run extraction on load
        setTimeout(extractHandwriting, 1000);
    </script>
</head>
<body>
    <h1>Handwriting Data Extractor</h1>
    <p>Check browser console for output...</p>
</body>
</html>`;

fs.writeFileSync(path.join(__dirname, 'www', 'extract-handwriting.html'), extractorHtml);
console.log('✅ Created extractor page: http://localhost:8080/extract-handwriting.html');

// Method 2: Direct filesystem approach
console.log('\n📋 Method 2: Filesystem approach');

// Common browser storage locations
const browserStoragePaths = [
    // Chrome/Chromium
    `${process.env.HOME}/.config/google-chrome/Default/Local Storage`, 
    `${process.env.HOME}/.config/chromium/Default/Local Storage`,
    `${process.env.HOME}/.var/app/com.google.Chrome/config/google-chrome/Default/Local Storage`,
    
    // Firefox
    `${process.env.HOME}/.mozilla/firefox/*.default/storage/default`, 
    `${process.env.HOME}/.mozilla/firefox/*.default/storage/permanent`,
    
    // Snap packages
    `${process.env.HOME}/snap/chromium/common/.config/chromium/Default/Local Storage`,
    `${process.env.HOME}/snap/brave/common/.config/BraveSoftware/Brave-Browser/Default/Local Storage`,
    
    // Flatpak
    `${process.env.HOME}/.var/app/com.brave.Browser/config/BraveSoftware/Brave-Browser/Default/Local Storage`,
];

console.log('🔍 Checking browser storage locations...');

let found = false;
for (const storagePath of browserStoragePaths) {
    try {
        if (fs.existsSync(storagePath)) {
            console.log(`📍 Found browser storage: ${storagePath}`);
            
            // Look for localhost:8080 related files
            const files = fs.readdirSync(storagePath);
            const localhostFiles = files.filter(f => f.includes('localhost') || f.includes('127.0.0.1'));
            
            if (localhostFiles.length > 0) {
                console.log('✅ Found localhost storage files:');
                localhostFiles.forEach(file => {
                    console.log(`   - ${file}`);
                });
                found = true;
            }
        }
    } catch (error) {
        // Continue to next path
    }
}

if (!found) {
    console.log('❌ No browser storage found with localhost data');
}

console.log('\n🎯 Instructions:');
console.log('1. Open http://localhost:8080/extract-handwriting.html');
console.log('2. Check browser console for handwriting data');
console.log('3. If data is found, it will automatically download');
console.log('4. Use the downloaded JSON file with create-preload.js');

console.log('\n💡 Alternative: Open http://localhost:8080 and manually export:');
console.log('   - Press F12 → Console');
console.log('   - Paste: localStorage.getItem(\'wonderfulapp.hands.v1\')');
console.log('   - Copy the output and save as JSON file');