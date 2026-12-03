import QtQuick
import QtQuick.Controls.Basic
import QtQuick.Layouts

ColumnLayout {
    id: multi
    required property var labels
    required property var hosts
    required property string skin
    required property real viewportHeight
    spacing: 20

    Repeater {
        model: multi.labels

        ColumnLayout {
            id: host
            required property string modelData
            required property int index
            readonly property var payload: multi.hosts[index]?.latest
            Layout.fillWidth: true
            spacing: 10

            Label {
                Layout.fillWidth: true
                bottomPadding: 6
                text: host.modelData
                textFormat: Text.PlainText
                wrapMode: Text.Wrap
                color: "#4c9aff"
                font.pixelSize: 13
                font.weight: Font.DemiBold
                font.letterSpacing: 0.3
                background: Item {
                    Rectangle {
                        anchors.bottom: parent.bottom
                        width: parent.width
                        height: 1
                        color: "#264c9aff"
                    }
                }
            }

            Label {
                visible: !host.payload
                Layout.fillWidth: true
                topPadding: 8
                bottomPadding: 8
                text: "Waiting..."
                color: "#40ffffff"
                font.pixelSize: 12
            }

            Label {
                visible: host.payload?.ok === false
                Layout.fillWidth: true
                Layout.bottomMargin: 0
                padding: 10
                leftPadding: 12
                rightPadding: 12
                text: host.payload?.error || "Unknown error"
                textFormat: Text.PlainText
                wrapMode: Text.Wrap
                color: "#ff4757"
                font.pixelSize: 12
                background: Rectangle {
                    color: "#0fff4757"
                    border.color: "#26ff4757"
                    radius: 6
                }
            }

            LegacyCard {
                active: multi.visible && host.payload?.ok === true
                visible: active
                Layout.fillWidth: true
                compact: true
                skin: multi.skin
                payload: host.payload
                viewportHeight: multi.viewportHeight
            }
        }
    }
}
