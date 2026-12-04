#!/bin/bash

# Setup script for preloaded handwriting in Wonderful App iOS build

echo "🎯 Setting up preloaded handwriting for iOS build"
echo "================================================="

# Check if we have a handwriting JSON file
if [ $# -eq 0 ]; then
    echo "❌ Usage: $0 <handwriting-json-file>"
    echo "   Example: $0 my-handwriting.json"
    echo ""
    echo "📋 First, export your handwriting:"
    echo "   1. Open http://localhost:8080"
    echo "   2. Press F12 → Console"
    echo "   3. Run: localStorage.getItem('wonderfulapp.hands.v1')"
    echo "   4. Copy the output and save as JSON file"
    exit 1
fi

JSON_FILE="$1"

if [ ! -f "$JSON_FILE" ]; then
    echo "❌ File not found: $JSON_FILE"
    exit 1
fi

echo "✅ Found handwriting file: $JSON_FILE"

# Create the preload script
echo "📦 Creating preload script..."
cd /home/barthwal/wonderful-app

# Use our create-preload.js script
if [ ! -f "create-preload.js" ]; then
    echo "❌ create-preload.js not found"
    exit 1
fi

node create-preload.js "$JSON_FILE"

if [ $? -ne 0 ]; then
    echo "❌ Failed to create preload script"
    exit 1
fi

echo "✅ Preload script created: preload-handwriting.js"

# Add to www directory
echo "📁 Adding to www directory..."
cp preload-handwriting.js www/

if [ $? -ne 0 ]; then
    echo "❌ Failed to copy preload script to www/"
    exit 1
fi

echo "✅ Copied to www/preload-handwriting.js"

# Add to index.html
echo "📝 Adding to index.html..."
if [ ! -f "www/index.html" ]; then
    echo "❌ www/index.html not found"
    exit 1
fi

# Create backup
cp www/index.html www/index.html.backup

# Add the script tag before other scripts
sed -i '/<script src=".*\/app\.js"/i <script src="preload-handwriting.js"></script>' www/index.html

if [ $? -ne 0 ]; then
    echo "❌ Failed to update index.html"
    cp www/index.html.backup www/index.html
    exit 1
fi

echo "✅ Added to index.html"

# Rebuild the app
echo "🔨 Rebuilding app..."
npm run build

if [ $? -ne 0 ]; then
    echo "❌ Build failed"
    cp www/index.html.backup www/index.html
    exit 1
fi

echo "✅ Build successful"

# Sync with iOS
echo "📱 Syncing with iOS..."
npx cap sync ios

if [ $? -ne 0 ]; then
    echo "❌ iOS sync failed"
    exit 1
fi

echo "✅ iOS sync completed"

echo ""
echo "🎉 Setup complete!"
echo "📦 Your handwriting is now preloaded in the iOS build"
echo "🚀 Next steps:"
echo "   - npx cap open ios"
echo "   - Build and run in Xcode"
echo ""
echo "💡 Your handwriting will be automatically loaded when the app starts"