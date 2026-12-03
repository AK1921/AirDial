package org.vmn.mesh

import android.os.Bundle
import com.getcapacitor.BridgeActivity

class MainActivity : BridgeActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        registerPlugin(VmnCallPlugin::class.java)
        registerPlugin(VmnBluetoothPlugin::class.java)
        registerPlugin(VmnWifiDirectPlugin::class.java)
        super.onCreate(savedInstanceState)
    }
}

