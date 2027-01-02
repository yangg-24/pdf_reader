package com.yangg.pdfreader;

import android.os.Bundle;
import androidx.activity.EdgeToEdge;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        // Giữ đúng cỡ chữ web (tránh Android tự phóng chữ làm lệch text layer/bôi đen)
        getBridge().getWebView().getSettings().setTextZoom(100);
        EdgeToEdge.enable(this);
    }
}
