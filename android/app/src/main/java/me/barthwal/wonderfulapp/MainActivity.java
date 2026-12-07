package me.barthwal.wonderfulapp;

import android.os.Bundle;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(SppPrinterPlugin.class);
        registerPlugin(DigitalInkPlugin.class);
        super.onCreate(savedInstanceState);
    }
}
